// Fit the printed text in layout pixels. A book can be rotating or a small
// distance away during its entrance; the final typesetting must stay the same.
(() => {
  'use strict';

  function fitBlock(block, variable) {
    if (!block || !block.clientWidth || !block.clientHeight) return;
    const fits = () => block.scrollHeight <= block.clientHeight && block.scrollWidth <= block.clientWidth;
    const size = quarterPoints => block.style.setProperty(variable, (quarterPoints / 4) + 'px');

    block.style.removeProperty(variable);
    const question = variable === '--question-size';
    if (question) block.removeAttribute('data-dense');
    if (fits()) return;
    if (question) {
      // On a crowded leaf, tighten the leading first to keep the characters larger.
      block.setAttribute('data-dense','');
      if (fits()) return;
    }
    let high = Math.floor(parseFloat(getComputedStyle(block).fontSize) * 4);
    let low = 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      size(mid);
      if (fits()) low = mid;
      else high = mid - 1;
    }
    size(low);
  }

  window.fitReaderText = (reading, material) => {
    fitBlock(reading, '--question-size');
    if (material?.open && !material.hidden) fitBlock(material, '--material-size');
  };

  window.renderReaderMaterial = (details, material) => {
    const content = details.lastElementChild;
    content.replaceChildren();
    details.hidden = !material?.rows?.length;
    details.open = !details.hidden;
    if (details.hidden) return;
    details.querySelector('summary').textContent = material.title || '查看材料';
    const table = document.createElement('table');
    const heading = table.createTHead().insertRow();
    for (const title of material.columns || []) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = title;
      heading.append(cell);
    }
    const rows = table.createTBody();
    for (const values of material.rows) {
      const row = rows.insertRow();
      for (const value of values) row.insertCell().textContent = value;
    }
    content.append(table);
    if (material.note) {
      const note = document.createElement('p');
      note.textContent = material.note;
      content.append(note);
    }
  };

  window.createReaderFit = reading => {
    const screen = reading.closest('#reader-screen');
    const material = screen.querySelector('#q-material');
    const fit = () => window.fitReaderText(reading, material);
    const resize = new ResizeObserver(fit);
    resize.observe(reading);
    if (material) {
      resize.observe(material);
      material.addEventListener('toggle', fit);
    }
    document.fonts?.addEventListener('loadingdone', fit);
    return fit;
  };
})();
