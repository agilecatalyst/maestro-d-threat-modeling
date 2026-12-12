import { useEffect, useRef } from "react";

type Props = {
  open: boolean;
  src: string;
  title: string;
  onClose: () => void;
};

export function DiagramLightbox({ open, src, title, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="bistro-dialog lightbox-dialog"
      aria-labelledby="lightbox-diagram-title"
      onClose={onClose}
      {...({ closedby: "any" } as Record<string, string>)}
    >
      <div className="bistro-dialog-header" style={{ marginBottom: "0.75rem" }}>
        <div>
          <span className="kicker-tag">Architecture Blueprint</span>
          <h1 id="lightbox-diagram-title" className="dialog-title">
            {title}
          </h1>
        </div>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Close (Esc)
        </button>
      </div>
      <div className="lightbox-canvas">
        <img src={src} alt={`${title} architecture diagram`} />
      </div>
    </dialog>
  );
}
