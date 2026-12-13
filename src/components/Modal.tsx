import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  maxWidthClass?: string;
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidthClass = 'max-w-lg',
}: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node || !open) return;
    const previous = document.activeElement;
    node.showModal();
    return () => { node.close(); if (previous instanceof HTMLElement) previous.focus(); };
  }, [open]);
  if (!open) return null;

  return (
    <dialog ref={dialog} aria-label={title} onCancel={event => {event.preventDefault();onClose();}}
      className="m-auto bg-transparent text-inherit w-full p-4 backdrop:bg-black/70 flex justify-center">
      <div
        className={`w-full ${maxWidthClass} rounded-xl bg-[#111A15] border border-[#263F32] shadow-2xl overflow-hidden`}
      >
        <div className="px-5 py-3.5 border-b border-[#1F3228] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">{title}</h3>
          <button
            aria-label="Close dialog" type="button" onClick={onClose}
            className="p-1 rounded-md text-[#779384] hover:text-white hover:bg-[#1D2F25] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </dialog>
  );
}
