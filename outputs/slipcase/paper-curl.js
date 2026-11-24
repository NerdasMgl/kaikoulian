/* Curl a printed leaf around a travelling cylinder. Coordinates are measured
   in page heights, starting at the sewn edge. The flat tail and the arc join
   with the same tangent, so the print follows a continuous sheet. */
window.createPaperCurlRenderer = function createPaperCurlRenderer(canvas) {
  const columns = 30, rows = 52, stride = 8;
  const vertices = new Float32Array((columns + 1) * (rows + 1) * stride);
  const indices = new Uint16Array(columns * rows * 6);
  const clamp = (x, low = 0, high = 1) => Math.min(high, Math.max(low, x));
  const smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  let write = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const a = row * (columns + 1) + col, b = a + 1, c = a + columns + 1;
      indices.set([a, b, c, c, b, c + 1], write);
      write += 6;
    }
  }

  function curl(sheet, p, aspect) {
    p = clamp(p);
    const edge = clamp(sheet.corner ?? .82), grip = clamp(sheet.gripY ?? 1);
    const sideways = clamp((sheet.gripX ?? edge) - edge, -.45, .45);
    const lift = Math.sin(Math.PI * p);
    // The touched corner leads the roll. As more paper crosses the binding,
    // tension progressively brings the free edge parallel to the spine.
    const slope = ((edge - .5) * 1.50 - sideways * 1.05) *
      (1 - .86 * smooth(.19, .82, p));
    const ny = 1 / Math.hypot(1, slope), nx = slope * ny;
    const advance = clamp(p / (.61 - .085 * (1 - grip)));
    const remaining = 1 - Math.pow(advance, .78);
    const crease = Math.abs(nx) * aspect / 2 + ny * (.012 + .988 * remaining);
    const baseAngle = Math.PI * Math.pow(p, 1.42);
    const radius = .070 + .162 * lift;
    const maxAngle = (Math.PI - baseAngle) * smooth(0, .19, p);
    return {nx,ny,crease,radius,arcLength:radius*maxAngle,
      sinBase:Math.sin(baseAngle),cosBase:Math.cos(baseAngle),
      sinEnd:Math.sin(maxAngle),cosEnd:Math.cos(maxAngle)};
  }

  function point(out, i, shape, aspect, u, v) {
    const x = (u - .5) * aspect;
    const dist = Math.max(0, x * shape.nx + v * shape.ny - shape.crease);
    const inTail = dist >= shape.arcLength;
    const angle = dist / shape.radius;
    const sin = inTail ? shape.sinEnd : Math.sin(angle);
    const cos = inTail ? shape.cosEnd : Math.cos(angle);
    const tail = Math.max(0, dist - shape.arcLength);
    const shift = shape.radius * sin + tail * cos - dist;
    const height = shape.radius * (1 - cos) + tail * sin;
    const y = v + shape.ny * shift;
    out[i] = x + shape.nx * shift;
    out[i+1] = shape.cosBase * y - shape.sinBase * height;
    out[i+2] = shape.sinBase * y + shape.cosBase * height;
    out[i+3] = -shape.nx * sin;
    out[i+4] = -shape.ny * sin * shape.cosBase - cos * shape.sinBase;
    out[i+5] = cos * shape.cosBase - shape.ny * sin * shape.sinBase;
  }

  const contact = new Float64Array(stride);
  function contactY(sheet, p, u, v, aspect) {
    point(contact,0,curl(sheet,p,aspect),aspect,u,v);
    return contact[1] / (1 - contact[2]/6.8);
  }

  function bend(sheet, aspect) {
    const shape = curl(sheet,sheet.p,aspect);
    let lean = 0;
    if (sheet.manual && Number.isFinite(sheet.gripX)) {
      // Lean only the raised paper toward the thumb. Contact with either
      // resting page and the sewn edge remain pinned at their true positions.
      point(contact,0,shape,aspect,sheet.corner,sheet.gripY ?? 1);
      const wanted = (sheet.gripX - .5) * aspect * (1 - contact[2]/6.8);
      lean = clamp((wanted - contact[0])/Math.max(.025,contact[2]), -.72, .72);
    }
    let i = 0;
    for (let row = 0; row <= rows; row++) {
      const v = row / rows;
      for (let col = 0; col <= columns; col++) {
        const u = col / columns;
        point(vertices, i, shape, aspect, u, v);
        vertices[i] += lean*vertices[i+2];
        vertices[i+1] *= sheet.dir;
        vertices[i+4] *= sheet.dir;
        vertices[i+5] -= lean*vertices[i+3];
        vertices[i+6] = u;vertices[i+7] = v;
        i += stride;
      }
    }
  }

  function hardware(gl) {
    const vertex = `
      precision highp float;
      precision highp int;
      attribute vec3 aPosition, aNormal;
      attribute vec2 aUV;
      uniform vec2 uExtent;
      uniform int uPass;
      uniform float uOrder;
      varying vec2 uv;
      varying vec3 norm;
      varying float elevation;
      void main() {
        uv = aUV;
        norm = aNormal;
        elevation = aPosition.z;
        vec2 xy = aPosition.xy;
        float w = 1.0;
        if (uPass == 0) {
          w -= aPosition.z / 6.8;
        } else if (uPass == 1) {
          xy += vec2(.21, .29) * aPosition.z;
        }
        gl_Position = vec4(xy.x / uExtent.x, -xy.y / uExtent.y,
                           (.6 - aPosition.z * .95 - uOrder) * w, w);
      }`;
    const fragment = `
      precision highp float;
      precision highp int;
      uniform sampler2D uFront, uBack;
      uniform vec2 uExtent, uPenumbra;
      uniform float uDir, uLift;
      uniform int uPass;
      varying vec2 uv;
      varying vec3 norm;
      varying float elevation;
      void main() {
        if (uPass == 1) {
          gl_FragColor = vec4(vec3((.23 + .15 * clamp(elevation, 0., 1.)) * uLift), 1.);
          return;
        }
        if (uPass == 2) {
          vec2 t = vec2(uv.x, 1. - uv.y);
          float a = texture2D(uFront, t).r * .16;
          for (int i = 0; i < 8; ++i) {
            float angle = float(i) * .785398;
            vec2 d = vec2(cos(angle), sin(angle)) * uPenumbra;
            a += texture2D(uFront, t + d * .57).r * .073;
            a += texture2D(uFront, t + d * 1.35).r * .032;
          }
          gl_FragColor = vec4(vec3(.21, .14, .075) * a, a);
          return;
        }
        if (uPass == 3) {
          gl_FragColor = texture2D(uFront, uv);
          return;
        }
        bool front = uDir > 0. ? !gl_FrontFacing : gl_FrontFacing;
        vec2 t = vec2(uv.x, (uDir > 0.) == front ? uv.y : 1. - uv.y);
        vec3 paper = front ? texture2D(uFront, t).rgb : texture2D(uBack, t).rgb;
        vec3 n = normalize(front ? norm : -norm);
        float diffuse = max(0., dot(n, vec3(-.25, -.38, .89)));
        float rim = pow(1. - min(1., abs(n.z)), 3.);
        float shade = (.89 - diffuse) * .24 + (!front ? .025 : 0.);
        paper *= 1. - vec3(.86, .96, 1.10) * shade * uLift;
        paper += vec3(.011, .009, .007) * rim * uLift;
        float edge = smoothstep(.9968, 1., uv.y) * uLift;
        gl_FragColor = vec4(mix(paper, vec3(1., .97, .89), edge * .33), 1.);
      }`;
    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const error = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(error);
      }
      return shader;
    }
    const program = gl.createProgram();
    const v = compile(gl.VERTEX_SHADER, vertex), f = compile(gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(program, v); gl.attachShader(program, f);
    gl.linkProgram(program); gl.deleteShader(v); gl.deleteShader(f);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const uniform = {};
    for (const key of ['Extent','Pass','Order','Front','Back','Dir','Lift','Penumbra']) {
      uniform[key] = gl.getUniformLocation(program, 'u' + key);
    }
    const mesh = gl.createBuffer(), elements = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh);
    gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW);
    const floatBytes = Float32Array.BYTES_PER_ELEMENT;
    for (const [key, size, offset] of [['Position',3,0],['Normal',3,3],['UV',2,6]]) {
      const loc = gl.getAttribLocation(program, 'a' + key);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * floatBytes, offset * floatBytes);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.uniform1i(uniform.Front, 0); gl.uniform1i(uniform.Back, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthFunc(gl.LEQUAL);

    const textures = new Map();
    let heldPixels = 0;
    function newTexture() {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tex;
    }
    function select(image, unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      let tex = textures.get(image);
      if (tex) {
        textures.delete(image);
        gl.bindTexture(gl.TEXTURE_2D, tex);
      } else {
        tex = newTexture();
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        heldPixels += image.width * image.height;
      }
      textures.set(image, tex);
      while (textures.size > 6 && heldPixels > 10_000_000) {
        const [old, handle] = textures.entries().next().value;
        gl.deleteTexture(handle); textures.delete(old);
        heldPixels -= old.width * old.height;
      }
    }

    const quad = new Float32Array(4 * stride);
    function rectangle(left, top, right, bottom, u0=0, u1=1) {
      const coords = [[left,top,u0,0],[left,bottom,u0,1],[right,top,u1,0],[right,bottom,u1,1]];
      for (let n = 0; n < 4; n++) {
        const [x, y, u, v] = coords[n], i = n * stride;
        quad[i] = x; quad[i+1] = y; quad[i+6] = u; quad[i+7] = v;
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, quad);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    const shadowMap = gl.createFramebuffer();
    const mask = newTexture();
    let maskW = 0, maskH = 0;
    function shadowTarget() {
      const w = Math.max(1, Math.ceil(canvas.width / 4)), h = Math.max(1, Math.ceil(canvas.height / 4));
      if (w !== maskW || h !== maskH) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, mask);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, shadowMap);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, mask, 0);
        maskW = w; maskH = h;
      } else gl.bindFramebuffer(gl.FRAMEBUFFER, shadowMap);
      // Even an inactive sampler must not reference the active render target.
      for (let slot = 0; slot < 2; slot++) {
        gl.activeTexture(gl.TEXTURE0 + slot);
        gl.bindTexture(gl.TEXTURE_2D, blank);
      }
      gl.viewport(0, 0, w, h);
    }
    const blank = newTexture();
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
    function leaf(layer, order) {
      gl.uniform1f(uniform.Order, order * .0003);
      gl.uniform1f(uniform.Dir, layer.dir);
      gl.uniform1f(uniform.Lift, Math.sin(Math.PI * clamp(layer.p)));
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices);
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
    }
    function clear() {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0,0,0,0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    return {
      clear,
      draw(layers, width, height, bleed) {
        const aspect = width / (height / 2), extent = aspect * (.5 + bleed);
        gl.uniform2f(uniform.Extent, extent, 1);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
        shadowTarget();
        gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1i(uniform.Pass, 1);
        for (const layer of layers) { bend(layer, aspect); leaf(layer, 0); }
        clear();
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.enable(gl.BLEND);
        gl.uniform1i(uniform.Pass, 3);
        const first = layers[0], top = first.dir > 0 ? -1 : 0;
        select(first.stationary, 0);
        rectangle(-aspect / 2, top, aspect / 2, top + 1);
        if (first.exposed) {
          select(first.exposed, 0);
          rectangle(-aspect / 2, -top-1, aspect / 2, -top);
        }
        gl.uniform1i(uniform.Pass, 2);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, mask);
        const softness = 2.5 + 4.5 * Math.sin(Math.PI * clamp(first.p));
        gl.uniform2f(uniform.Penumbra, softness / (width * (1+2*bleed)), softness / height);
        const cut = bleed / (1 + 2 * bleed);
        rectangle(-aspect/2, -1, aspect/2, 1, cut, 1-cut);
        gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST);
        gl.uniform1i(uniform.Pass, 0);
        layers.forEach((layer, i) => {
          bend(layer, aspect);
          select(layer.front, 0); select(layer.back, 1);
          leaf(layer, i);
        });
      },
      destroy() {
        for (const handle of textures.values()) gl.deleteTexture(handle);
        textures.clear();
        gl.deleteTexture(mask); gl.deleteTexture(blank); gl.deleteFramebuffer(shadowMap);
        gl.deleteBuffer(mesh); gl.deleteBuffer(elements); gl.deleteProgram(program);
      }
    };
  }

  // Without a GPU, rasterize the very same sheet into one opaque pixel buffer.
  // Independent antialiased clips cannot tile at a diagonal on iOS Canvas2D.
  function software(target) {
    const ctx = target.getContext('2d');
    if (!ctx) return null;
    const buffer = document.createElement('canvas');
    const brush = buffer.getContext('2d');
    const sources = new WeakMap();
    const projected = new Float32Array(vertices.length);
    let image = null, depth = null;
    function source(face, w, h) {
      const cached = sources.get(face);
      if (cached && cached.width === w && cached.height === h) return cached;
      const tmp = document.createElement('canvas');
      tmp.width = w; tmp.height = h;
      const g = tmp.getContext('2d', {willReadFrequently:true});
      g.drawImage(face, 0, 0, w, h);
      const pixels = g.getImageData(0, 0, w, h);
      sources.set(face, pixels);
      return pixels;
    }
    function castShadow(layer, unit, cx, cy) {
      // The blurred outer envelope suffices at this scale. Include interior
      // arc samples since its highest point can lie inside the perimeter.
      const pts = [];
      for (let row = 0; row <= rows; row += 2) {
        for (let col = 0; col <= columns; col += 5) {
          const i = (row * (columns+1) + col) * stride;
          pts.push([cx + unit*(vertices[i]+.21*vertices[i+2]),
                    cy + unit*(vertices[i+1]+.29*vertices[i+2])]);
        }
      }
      pts.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
      const hull = [];
      const cross = (a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      function extend(p, bound) {
        while (hull.length > bound && cross(hull.at(-2),hull.at(-1),p) <= 0) hull.pop();
        hull.push(p);
      }
      for (const p of pts) extend(p, 1);
      const turn = hull.length;
      for (let i=pts.length-2; i>=0; i--) extend(pts[i], turn);
      ctx.save();
      const lift = Math.sin(Math.PI * clamp(layer.p));
      ctx.fillStyle = 'rgba(57,39,22,'+(.21*lift)+')';
      if ('filter' in ctx) ctx.filter = 'blur('+ (2 + 4*lift) * target.width / cx / 2 +'px)';
      else {ctx.shadowColor=ctx.fillStyle;ctx.shadowBlur=4*lift;}
      ctx.beginPath();
      hull.forEach(([x,y],n)=>n ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
      ctx.closePath();ctx.fill();ctx.restore();
    }
    function raster(layer, texW, texH, bias) {
      const unit = buffer.height / 2, cx = buffer.width / 2, cy = unit;
      const wave = Math.sin(Math.PI * clamp(layer.p));
      for (let i=0; i<vertices.length; i+=stride) {
        const w = 1 / (1-vertices[i+2]/6.8);
        projected[i] = cx + vertices[i]*unit*w;
        projected[i+1] = cy + vertices[i+1]*unit*w;
        projected[i+2] = vertices[i+2] + bias;
        projected[i+3] = (-.25*vertices[i+3]-.38*vertices[i+4]+.89*vertices[i+5]);
        projected[i+4] = vertices[i+6]; projected[i+5] = vertices[i+7];
      }
      const front = source(layer.front,texW,texH).data;
      const back = source(layer.back,texW,texH).data;
      const out=image.data, width=buffer.width, right=width-1, bottom=buffer.height-1;
      for (let i=0; i<indices.length; i+=3) {
        const a=indices[i]*stride, b=indices[i+1]*stride, c=indices[i+2]*stride;
        const ax=projected[a], ay=projected[a+1];
        const bx=projected[b], by=projected[b+1], cx=projected[c], cy=projected[c+1];
        const det=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
        if (Math.abs(det)<.005) continue;
        const left=Math.max(0, Math.ceil(Math.min(ax,bx,cx)-.5));
        const top=Math.max(0, Math.ceil(Math.min(ay,by,cy)-.5));
        const endX=Math.min(right, Math.floor(Math.max(ax,bx,cx)-.5));
        const endY=Math.min(bottom, Math.floor(Math.max(ay,by,cy)-.5));
        const ub=(cy-ay)/det, vb=-(cx-ax)/det, uc=-(by-ay)/det, vc=(bx-ax)/det;
        const frontFacing=(det>0)===(layer.dir>0), tex=frontFacing?front:back;
        const reverse=(layer.dir>0)!==frontFacing, facing=frontFacing?1:-1;
        const x0=left+.5-ax;
        for (let y=top; y<=endY; y++) {
          const y0=y+.5-ay;
          let s=ub*x0+vb*y0, t=uc*x0+vc*y0, offset=y*width+left;
          for (let x=left; x<=endX; x++,offset++,s+=ub,t+=uc) {
            const r=1-s-t;
            if (s<-.0001 || t<-.0001 || r<-.0001) continue;
            const z=r*projected[a+2]+s*projected[b+2]+t*projected[c+2];
            if (z<depth[offset]) continue;
            depth[offset]=z;
            const u=r*projected[a+4]+s*projected[b+4]+t*projected[c+4];
            const v=r*projected[a+5]+s*projected[b+5]+t*projected[c+5];
            const tx=clamp(Math.round(u*(texW-1)),0,texW-1);
            const ty=clamp(Math.round((reverse?1-v:v)*(texH-1)),0,texH-1);
            const idx=(ty*texW+tx)*4, pos=offset*4;
            const diffuse=Math.max(0, facing*(r*projected[a+3]+s*projected[b+3]+t*projected[c+3]));
            const shade=((.89-diffuse)*.24+(frontFacing?0:.025))*wave;
            out[pos]=tex[idx]*(1-.86*shade);out[pos+1]=tex[idx+1]*(1-.96*shade);
            out[pos+2]=tex[idx+2]*(1-1.1*shade);out[pos+3]=255;
          }
        }
      }
    }
    function clear() { ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,target.width,target.height); }
    return {
      clear,
      draw(layers, width, height, bleed) {
        clear();
        const totalWidth=width*(1+2*bleed), ratio=Math.min(1.25,target.height/height);
        const sw=Math.max(1,Math.round(totalWidth*ratio)), sh=Math.max(1,Math.round(height*ratio));
        if (buffer.width!==sw || buffer.height!==sh || !image) {
          buffer.width=sw; buffer.height=sh;
          image=brush.createImageData(sw,sh);depth=new Float32Array(sw*sh);
        }
        image.data.fill(0);depth.fill(-Infinity);
        const first=layers[0], reach=height/2, top=first.dir>0?0:reach;
        ctx.setTransform(target.width/totalWidth,0,0,target.height/height,0,0);
        ctx.drawImage(first.stationary,bleed*width,top,width,reach);
        if (first.exposed) ctx.drawImage(first.exposed,bleed*width,reach-top,width,reach);
        ctx.save();ctx.beginPath();ctx.rect(bleed*width,0,width,height);ctx.clip();
        layers.forEach((layer,i)=>{
          bend(layer,width/reach);
          castShadow(layer,reach,totalWidth/2,reach);
          raster(layer,Math.max(1,Math.round(width*ratio)),Math.max(1,Math.round(reach*ratio)),i*.0003);
        });
        ctx.restore();
        brush.putImageData(image,0,0);ctx.drawImage(buffer,0,0,totalWidth,height);
      },
      destroy() { buffer.width=buffer.height=1;image=null;depth=null; }
    };
  }

  let gl;
  try {
    gl = canvas.getContext('webgl', {
      alpha:true, antialias:true, depth:true, stencil:false, premultipliedAlpha:true
    });
  } catch { /* A host can explicitly disable accelerated drawing. */ }
  if (!gl) {
    const fallback = software(canvas);
    if (fallback) fallback.contactY = contactY;
    return fallback;
  }
  let gpu=null, backup=null, spare=null;
  function startGPU() {
    try { gpu=hardware(gl); } catch { gpu=null; }
  }
  function backupCanvas() {
    if (!spare) {
      spare=document.createElement('canvas');
      spare.setAttribute('aria-hidden','true');
      canvas.after(spare);
      backup=software(spare);
    }
    spare.style.cssText=canvas.style.cssText;
    const style=getComputedStyle(canvas);
    Object.assign(spare.style,{position:style.position,zIndex:style.zIndex,display:'block'});
    if (spare.width!==canvas.width) spare.width=canvas.width;
    if (spare.height!==canvas.height) spare.height=canvas.height;
    return backup;
  }
  const lost = event => {event.preventDefault();gpu=null;};
  const restored = () => {startGPU();if (gpu && spare) spare.style.display='none';};
  canvas.addEventListener('webglcontextlost',lost);
  canvas.addEventListener('webglcontextrestored',restored);
  startGPU();
  return {
    contactY,
    draw(layers,w,h,bleed) {
      if (gpu && !gl.isContextLost()) gpu.draw(layers,w,h,bleed);
      else backupCanvas()?.draw(layers,w,h,bleed);
    },
    clear() {gpu?.clear();if (spare) spare.style.display='none';},
    destroy() {
      canvas.removeEventListener('webglcontextlost',lost);
      canvas.removeEventListener('webglcontextrestored',restored);
      gpu?.destroy();backup?.destroy();spare?.remove();
    }
  };
};
