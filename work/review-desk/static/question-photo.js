export const maxQuestionPhotoBytes = 12 * 1024 * 1024;

export async function prepareQuestionPhoto(file, preview) {
  // iOS may keep the HEIC filename after delivering a JPEG. Inspect the actual container.
  const header = await file.slice(4, 68).text();
  if (!header.startsWith('ftyp') || !/heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif|avis/.test(header))
    return file;

  let canvas;
  try {
    await preview.decode();
    const width = preview.naturalWidth, height = preview.naturalHeight;
    if (!width || !height) return file;
    // Keep small print readable while bounding canvas memory on phones with 48 MP cameras.
    const scale = Math.min(1, 3200 / Math.max(width, height));
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(preview, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!jpeg?.size || jpeg.type !== 'image/jpeg') return file;
    return new File([jpeg], file.name.replace(/\.[^.]*$/, '') + '.jpg', {type: jpeg.type});
  } catch {
    // The server can still recognize the original on hosts with a native HEIF decoder.
    return file;
  } finally {
    if (canvas) canvas.width = canvas.height = 0;
  }
}
