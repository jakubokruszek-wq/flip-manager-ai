'use client';

import {useEffect,useRef,type ReactNode} from 'react';

// Native modal keeps the payment form above the mobile navigation and traps focus.
export function PaymentEditor({active,label,onClose,children}:{active:boolean;label:string;onClose:()=>void;children:ReactNode}) {
 const ref=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  if(!active)return;
  const dialog=ref.current;
  dialog?.showModal();
  return()=>dialog?.close();
 },[active]);
 if(!active)return children;
 return <dialog ref={ref} aria-label={label} onCancel={event=>{event.preventDefault();onClose();}} className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-2xl border border-border bg-background p-0 text-foreground backdrop:bg-black/60">{children}</dialog>;
}
