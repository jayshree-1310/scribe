/**
 * Whether an event came from inside a `<dialog>`. A dialog is drawn on top but
 * sits in the DOM of whatever opened it, so its clicks and keys reach that
 * thing's handlers too, and they should leave them alone.
 */
export function inDialog(event: { target: EventTarget | null }): boolean {
  return event.target instanceof Element && event.target.closest('dialog') !== null
}
