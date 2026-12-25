'use client';

import * as React from 'react';
import { Toast as ToastPrimitive } from '@base-ui/react/toast';
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';

const toast = ToastPrimitive.createToastManager();

function supportsPopoverApi(): boolean {
  return (
    typeof HTMLElement !== 'undefined' &&
    Object.hasOwn(HTMLElement.prototype, 'popover')
  );
}

function mergeClassName<T>(
  base: string,
  className?: string | ((state: T) => string | undefined)
): string | ((state: T) => string | undefined) {
  if (typeof className === 'function') {
    return (state: T) => cn(base, className(state));
  }
  return cn(base, className);
}

/**
 * Root provider wrapping `@base-ui/react/toast` ToastPrimitive.Provider.
 *
 * @param props - Base UI Toast provider props (`limit`, `timeout`, `toastManager`, `children`).
 * @returns Provider element.
 * @example
 * <ToastProvider limit={3} timeout={5000}>{children}</ToastProvider>
 */
function ToastProvider({ ...props }: ToastPrimitive.Provider.Props) {
  return <ToastPrimitive.Provider {...props} />;
}

/**
 * Portal wrapper for rendering the toast viewport outside local overflow/stacking contexts.
 *
 * @param props - Base UI Toast portal props.
 * @returns Portal element.
 */
function ToastPortal({ ...props }: ToastPrimitive.Portal.Props) {
  return <ToastPrimitive.Portal data-slot="toast-portal" {...props} />;
}

/**
 * Accessible Top-Layer toast stack viewport (`popover="manual"` when supported, with fixed fallback).
 * Automatically promotes itself to the top layer when at least one toast is mounted and hides once empty.
 *
 * @param props - Base UI Toast viewport props.
 * @returns Viewport landmark region (`role="region"`).
 */
function ToastViewport({ className, ref: externalRef, ...props }: ToastPrimitive.Viewport.Props) {
  const { toasts } = ToastPrimitive.useToastManager();
  const internalRef = React.useRef<HTMLDivElement | null>(null);
  const hasVisible = toasts.length > 0;

  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      internalRef.current = node;
      if (typeof externalRef === 'function') {
        externalRef(node);
      } else if (externalRef && 'current' in externalRef) {
        (externalRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
      }
    },
    [externalRef]
  );

  React.useEffect(() => {
    const el = internalRef.current;
    if (!el || !supportsPopoverApi()) return;
    if (el.getAttribute('popover') !== 'manual') {
      el.setAttribute('popover', 'manual');
    }
  }, []);

  React.useEffect(() => {
    const el = internalRef.current;
    if (!el || !supportsPopoverApi()) return;
    if (el.getAttribute('popover') !== 'manual') {
      el.setAttribute('popover', 'manual');
    }
    try {
      const isOpen = el.matches(':popover-open');
      if (hasVisible && !isOpen) {
        el.showPopover();
      } else if (!hasVisible && isOpen) {
        el.hidePopover();
      }
    } catch {
      // Ignore InvalidStateError during rapid mount/unmount transitions
    }
  }, [hasVisible]);

  return (
    <ToastPrimitive.Viewport
      ref={setRef}
      data-slot="toast-viewport"
      data-open={hasVisible ? 'true' : undefined}
      aria-label="Notifikasi"
      className={mergeClassName('shadcn-toast-viewport', className)}
      {...props}
    />
  );
}

/**
 * Individual toast card root with 3D stacked deck transforms, hover expansion, and swipe-to-dismiss.
 *
 * @param props - Base UI Toast root props including the `toast` item object.
 * @returns Toast root element.
 */
function Toast({ className, ...props }: ToastPrimitive.Root.Props) {
  return (
    <ToastPrimitive.Root
      data-slot="toast"
      className={mergeClassName('shadcn-toast', className)}
      {...props}
    />
  );
}

/**
 * Flex row content wrapper inside a toast card that fades out behind the frontmost card.
 *
 * @param props - Base UI Toast content props.
 * @returns Content element.
 */
function ToastContent({ className, ...props }: ToastPrimitive.Content.Props) {
  return (
    <ToastPrimitive.Content
      data-slot="toast-content"
      className={mergeClassName('shadcn-toast-content', className)}
      {...props}
    />
  );
}

/**
 * Optional toast heading (`<h2>`). Base UI omits it when `title` is undefined.
 *
 * @param props - Base UI Toast title props.
 * @returns Title element.
 */
function ToastTitle({ className, ...props }: ToastPrimitive.Title.Props) {
  return (
    <ToastPrimitive.Title
      data-slot="toast-title"
      className={mergeClassName('shadcn-toast-title', className)}
      {...props}
    />
  );
}

/**
 * Toast description text (`<p>`).
 *
 * @param props - Base UI Toast description props.
 * @returns Description element.
 */
function ToastDescription({ className, ...props }: ToastPrimitive.Description.Props) {
  return (
    <ToastPrimitive.Description
      data-slot="toast-description"
      className={mergeClassName('shadcn-toast-description', className)}
      {...props}
    />
  );
}

/**
 * Optional compact outline action button inside a toast.
 *
 * @param props - Base UI Toast action props.
 * @returns Action button element.
 */
function ToastAction({ className, ...props }: ToastPrimitive.Action.Props) {
  return (
    <ToastPrimitive.Action
      data-slot="toast-action"
      className={mergeClassName('shadcn-toast-action', className)}
      {...props}
    />
  );
}

/**
 * Ghost icon close button with enlarged `44×44px` touch hit area.
 *
 * @param props - Base UI Toast close props.
 * @returns Close button element.
 */
function ToastClose({ className, children, ...props }: ToastPrimitive.Close.Props) {
  return (
    <ToastPrimitive.Close
      data-slot="toast-close"
      aria-label="Tutup notifikasi"
      className={mergeClassName('shadcn-toast-close', className)}
      {...props}
    >
      {children ?? <XIcon size={16} aria-hidden="true" />}
    </ToastPrimitive.Close>
  );
}

/**
 * Renders the shadcn/ui monochrome Lucide status icon (`error` uses semantic red).
 *
 * @param props - Object containing optional `type` string.
 * @returns Icon wrapper span or `null` when type is omitted/unrecognized.
 */
function ToastIcon({ type }: { type: string | undefined }) {
  let icon: React.ReactNode = null;

  if (type === 'success') {
    icon = <CircleCheckIcon size={16} aria-hidden="true" />;
  } else if (type === 'info') {
    icon = <InfoIcon size={16} aria-hidden="true" />;
  } else if (type === 'warning') {
    icon = <TriangleAlertIcon size={16} aria-hidden="true" />;
  } else if (type === 'error') {
    icon = <OctagonXIcon size={16} className="shadcn-toast-icon--error" aria-hidden="true" />;
  } else if (type === 'loading') {
    icon = <Loader2Icon size={16} className="shadcn-toast-icon-spin" aria-hidden="true" />;
  }

  if (!icon) {
    return null;
  }

  return (
    <span data-slot="toast-icon" className="shadcn-toast-icon">
      {icon}
    </span>
  );
}

function ToastList() {
  const { toasts } = ToastPrimitive.useToastManager();

  return (
    <>
      {toasts.map((toastItem) => (
        <Toast key={toastItem.id} toast={toastItem}>
          <ToastContent>
            <ToastIcon type={toastItem.type} />
            <div className="shadcn-toast-main">
              <div className="shadcn-toast-body">
                <ToastTitle />
                <ToastDescription />
              </div>
              <ToastAction />
            </div>
            <ToastClose />
          </ToastContent>
        </Toast>
      ))}
    </>
  );
}

/**
 * Complete shadcn/ui Base UI Toaster shell combining Provider, Portal, Viewport, and ToastList.
 *
 * @param props - Base UI Toast provider props (defaults `toastManager` to exported `toast`, `limit=3`, `timeout=5000`).
 * @returns Toaster wrapper element.
 * @example
 * <Toaster limit={3} timeout={5000}>{children}</Toaster>
 */
function Toaster({
  children,
  toastManager = toast,
  limit = 3,
  timeout = 5000,
  ...props
}: ToastPrimitive.Provider.Props) {
  return (
    <ToastProvider toastManager={toastManager} limit={limit} timeout={timeout} {...props}>
      {children}
      <ToastPortal>
        <ToastViewport>
          <ToastList />
        </ToastViewport>
      </ToastPortal>
    </ToastProvider>
  );
}

const createToastManager = ToastPrimitive.createToastManager;
const useToastManager = ToastPrimitive.useToastManager;

export {
  Toaster,
  Toast,
  ToastAction,
  ToastClose,
  ToastContent,
  ToastDescription,
  ToastIcon,
  ToastPortal,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  createToastManager,
  toast,
  useToastManager,
};
