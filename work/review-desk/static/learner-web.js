function configureWeb(config) {
  'use strict';
  window.practiceWeb = true;
  window.practiceCloud = {scope:config.scope,baseURL:location.origin+config.base};
  const send = window.fetch.bind(window);
  window.fetch = (url,options={}) => {
    if (typeof url !== 'string' || !(url.startsWith('/api/app/') || url === '/api/transcribe' || url === '/evaluate')) return send(url,options);
    const endpoint = url === '/api/transcribe' ? '/api/app/transcribe' : url;
    const headers = new Headers(options.headers);
    headers.set('X-Practice-Cloud', config.scope);
    return send(config.base+endpoint,{...options,headers,credentials:'same-origin',redirect:'error'});
  };
  window.kaikoulianIOS = {
    headers:{'X-Practice-Cloud':config.scope},
    openSettings:()=>window.alert('请在浏览器地址栏旁的权限设置中允许使用麦克风，再回到本题继续。'),
    exportFile(blob,filename) {
      const link=document.createElement('a'), src=URL.createObjectURL(blob);
      link.href=src;link.download=filename;document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(src),60000);
    }
  };
}
