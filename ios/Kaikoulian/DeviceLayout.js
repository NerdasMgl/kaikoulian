// Installed only in the app's private, fixed-origin web view.
(() => {
  const host = window.webkit.messageHandlers;
  Object.defineProperty(window, 'kaikoulianIOS', { value: Object.freeze({
    headers: Object.freeze({'X-Practice-Session': '__SESSION__'}),
    openSettings: () => host.settings.postMessage(null),
    keepExamAwake: active => host.examAwake.postMessage(active),
    railHaptic: phase => host.railHaptic?.postMessage(phase),
    async exportFile(blob, filename) {
      const url = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      return host.shareFile.postMessage({ filename, base64: url.slice(url.indexOf(',') + 1) });
    }
  }) });
  addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style');
    style.textContent = `
      #desk, #footprint, #phone, #phone.er-landscape {
        width:100%;height:100%;border:0;border-radius:0;box-shadow:none;outline:none;transform:none;transition:none;
      }
      #footprint {visibility:visible}
      #phone > .status-rail,#phone > .home-rail{display:none}
      #phone > #book-app{inset:0;width:100%;height:100%}
      #phone .pj-page{padding-top:8px;padding-bottom:18px}
      #phone #practice-journal .pj-page.pr-recap{padding:0}
      #phone:not(.er-landscape) #exam-room .er-layout{padding-top:6px;padding-bottom:10px}
      #phone .pr-sheet{padding-bottom:12px}
    `;
    document.head.append(style);
    function orientation() {
      host.orientation.postMessage(document.getElementById('phone').classList.contains('er-landscape'));
    }
    addEventListener('examlayoutchange',orientation);
    orientation();
  },{once:true});
})();
