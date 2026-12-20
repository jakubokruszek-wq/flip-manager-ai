/** Android/browser Back consumes the preview entry before leaving the Finder route. */
export function openModalHistory(onBack: () => void, target: Window = window) {
  const marker = globalThis.crypto.randomUUID();
  target.history.pushState({ ...target.history.state, finderPreview: marker }, "");
  const pop = () => {
    if (target.history.state?.finderPreview !== marker) onBack();
  };
  target.addEventListener("popstate", pop);
  return {
    close() {
      if (target.history.state?.finderPreview === marker) target.history.back();
      else onBack();
    },
    dispose() { target.removeEventListener("popstate", pop); },
  };
}
