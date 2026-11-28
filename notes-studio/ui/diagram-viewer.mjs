const maxZoom = 8;
const zoomStep = 1.25;
const edge = 12;

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function control(name, label, mark) {
  const button = element('button', 'icon-btn notes-diagram-' + name, mark);
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  return button;
}

export function openDiagram(blob, opener, translate) {
  const viewer = element('dialog', 'notes-diagram-viewer');
  const heading = element('h2', 'notes-diagram-heading', translate('Mermaid diagram'));
  viewer.setAttribute('aria-label', heading.textContent);

  const toolbar = element('header', 'notes-diagram-toolbar');
  const controls = element('div', 'notes-diagram-controls');
  const closer = control('close', translate('Close'), '×');
  const decrease = control('zoom-out', translate('Zoom out'), '−');
  const increase = control('zoom-in', translate('Zoom in'), '+');
  const reset = control('fit', translate('Fit diagram'), '↺');
  const scale = element('output', 'notes-diagram-scale', '100%');
  controls.append(decrease, scale, increase, reset, closer);
  toolbar.append(heading, controls);

  const viewport = element('div', 'notes-diagram-viewport');
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', translate('Diagram canvas'));
  const canvas = element('div', 'notes-diagram-canvas');
  const image = element('img', 'notes-diagram-expanded');
  image.alt = heading.textContent;
  image.draggable = false;
  canvas.append(image);
  viewport.append(canvas);
  viewer.append(toolbar, viewport);

  let zoom = 1;
  function resize(requested, x, y) {
    if (!image.naturalWidth) return;
    zoom = Math.max(1, Math.min(maxZoom, requested));
    const frame = viewport.getBoundingClientRect();
    const prev = image.getBoundingClientRect();
    const focusX = x ?? frame.left + frame.width / 2;
    const focusY = y ?? frame.top + frame.height / 2;
    const anchorX = prev.width ? Math.max(0, Math.min(1, (focusX - prev.left) / prev.width)) : .5;
    const anchorY = prev.height ? Math.max(0, Math.min(1, (focusY - prev.top) / prev.height)) : .5;
    const fit = Math.min(1, Math.max(1, viewport.clientWidth - edge * 2) / image.naturalWidth,
      Math.max(1, viewport.clientHeight - edge * 2) / image.naturalHeight);
    image.style.width = image.naturalWidth * fit * zoom + 'px';
    image.style.height = image.naturalHeight * fit * zoom + 'px';

    const next = image.getBoundingClientRect();
    viewport.scrollBy(next.left + next.width * anchorX - focusX, next.top + next.height * anchorY - focusY);
    const percent = Math.round(zoom * 100) + '%';
    if (scale.value !== percent) scale.value = percent;
    decrease.disabled = zoom === 1;
    increase.disabled = zoom === maxZoom;
  }

  decrease.disabled = true;
  increase.disabled = true;
  decrease.onclick = () => resize(zoom / zoomStep);
  increase.onclick = () => resize(zoom * zoomStep);
  reset.onclick = () => resize(1);
  closer.onclick = () => viewer.close();
  viewport.addEventListener('keydown', event => {
    const next = (event.key === '+' || event.key === '=') ? zoom * zoomStep
      : event.key === '-' ? zoom / zoomStep : event.key === '0' ? 1 : null;
    if (next === null || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    resize(next);
  });
  viewport.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const delta = event.deltaY * ([1, 16, viewport.clientHeight][event.deltaMode] || 1);
    resize(zoom * Math.exp(-delta / 250), event.clientX, event.clientY);
  }, { passive: false });

  const pointers = new Map();
  function gesture() {
    const [first, second] = pointers.values();
    if (!second) return { x: first.clientX, y: first.clientY, distance: 0 };
    return {
      x: (first.clientX + second.clientX) / 2,
      y: (first.clientY + second.clientY) / 2,
      distance: Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
    };
  }
  viewport.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size === 2 || event.target === viewport) return;
    pointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add('is-panning');
    viewport.focus({ preventScroll: true });
    event.preventDefault();
  });
  viewport.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    const previous = gesture();
    pointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    const current = gesture();
    if (previous.distance > 0 && current.distance > 0) {
      resize(zoom * current.distance / previous.distance, previous.x, previous.y);
    }
    viewport.scrollBy(previous.x - current.x, previous.y - current.y);
  });
  const endPan = event => {
    pointers.delete(event.pointerId);
    if (!pointers.size) viewport.classList.remove('is-panning');
  };
  viewport.addEventListener('pointerup', endPan);
  viewport.addEventListener('pointercancel', endPan);
  viewport.addEventListener('lostpointercapture', endPan);

  const uri = URL.createObjectURL(blob);
  const observer = new ResizeObserver(() => resize(zoom));
  image.addEventListener('load', () => resize(zoom), { once: true });
  viewer.addEventListener('close', () => {
    observer.disconnect();
    URL.revokeObjectURL(uri);
    viewer.remove();
    if (opener.isConnected) opener.focus({ preventScroll: true });
  }, { once: true });
  document.body.append(viewer);
  viewer.showModal();
  closer.focus();
  observer.observe(viewport);
  image.src = uri;
}
