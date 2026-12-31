/** One question before an action that cannot be taken back. The same dialog everywhere, in place of the system's box.
 * The browser's own modal layer gives it focus, Escape and the covered page; nothing is mounted until a question is asked. */
type Question = {
  title: string; detail: string; yes: string; no?: string; danger?: boolean;
  /** Any element of the asking view, so a view in its own window asks in that window. */
  near?: Element | null;
};
export const askFirst = (question: Question): Promise<boolean> => askWhich(question).then(answer => answer === 'yes');
/** The same question with a third answer beside yes and no: "Save", "Leave without saving", "Cancel". A press outside the
 * question is the no. */
export function askWhich({ title, detail, yes, no = 'Cancel', other, danger = false, near }: Question & { other?: string }): Promise<'yes' | 'other' | 'no'> {
  const page = near?.ownerDocument ?? document;
  const dialog = page.createElement('dialog');
  if (typeof dialog.showModal !== 'function') return Promise.resolve(page.defaultView?.confirm(`${title}\n\n${detail}`) ? 'yes' : 'no');
  const back = page.activeElement as HTMLElement | null;
  const part = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string, className = '') => {
    const node = page.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const heading = part('h2', title), text = part('p', detail), actions = page.createElement('footer');
  const keep = part('button', no, 'ge-btn'), go = part('button', yes, danger ? 'ge-btn ge-btn-danger' : 'ge-btn ge-btn-primary');
  heading.id = 'ge-ask-title';
  text.id = 'ge-ask-detail';
  dialog.className = 'ge-ask';
  dialog.setAttribute('aria-labelledby', heading.id);
  dialog.setAttribute('aria-describedby', text.id);
  keep.type = go.type = 'button';
  const second = other ? part('button', other, 'ge-btn') : null;
  if (second) second.type = 'button';
  actions.append(keep, ...(second ? [second] : []), go);
  dialog.append(heading, text, actions);
  page.body.append(dialog);
  return new Promise(resolve => {
    const answer = (value: 'yes' | 'other' | 'no') => {
      dialog.remove();
      if (back?.isConnected) back.focus();
      resolve(value);
    };
    keep.addEventListener('click', () => answer('no'));
    go.addEventListener('click', () => answer('yes'));
    second?.addEventListener('click', () => answer('other'));
    dialog.addEventListener('click', event => {
      const box = dialog.getBoundingClientRect();
      if (event.target === dialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) answer('no');
    });
    // A click or key in the question is not a click outside the menu or drawer that asked it.
    for (const type of ['pointerdown', 'mousedown', 'keydown'] as const) dialog.addEventListener(type, event => event.stopPropagation());
    dialog.addEventListener('cancel', event => { event.preventDefault(); answer('no'); });
    dialog.showModal();
    (danger ? keep : go).focus();
  });
}
