/** Keep edits typed during a save. The response acknowledges only the submitted values. */
export function pendingKeyEdits(current: Record<string, string>, submitted: Record<string, string>) {
  return Object.fromEntries(Object.entries(current).filter(([name, value]) => value !== submitted[name]));
}

/** Launcher inputs are uncontrolled. Never reset a replacement value or an input outside this request. */
export function acknowledgeKeyFields(form: HTMLFormElement, submitted: Record<string, string>) {
  let dirty = false;
  for (const field of Array.from(form.querySelectorAll<HTMLInputElement>('input[type="password"][name]'))) {
    if (submitted[field.name] === field.value) field.value = '';
    if (field.value.trim()) dirty = true;
  }
  return dirty;
}
