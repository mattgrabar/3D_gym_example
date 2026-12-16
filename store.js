export const mode = 'local';
const key = 'primeGym.reference.pobedy2.v1.';
const read = stage => JSON.parse(localStorage.getItem(key + stage) || 'null');
function write(stage, layout) {
  const item = {layout, updatedAt: new Date().toISOString()};
  localStorage.setItem(key + stage, JSON.stringify(item));
  return item;
}
export async function loadPublished() { return read('published'); }
export async function loadDraft() { return read('draft'); }
export async function saveDraft(layout) { return write('draft', layout); }
export async function publishDraft() {
  const draft = read('draft');
  if (!draft) throw new Error('Сначала сохраните черновик.');
  return write('published', draft.layout);
}
