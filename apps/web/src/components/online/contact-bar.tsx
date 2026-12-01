/** The phone-width bar at the bottom of storefront pages: order on WhatsApp, or call (ADR-078). */
export function ContactBar({ order, phone, color, label, call }: { order: string | null; phone: string | null; color: string; label: string; call: string }) {
  if (!order && !phone) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-border bg-card/95 p-3 backdrop-blur sm:hidden">
      {order ? (
        <a href={order} target="_blank" rel="noreferrer" className="flex h-12 flex-1 items-center justify-center rounded-control font-semibold text-white" style={{ backgroundColor: color }}>
          {label}
        </a>
      ) : null}
      {phone ? (
        <a href={`tel:${phone}`} className="flex h-12 items-center justify-center rounded-control border border-border px-5 font-medium">
          {call}
        </a>
      ) : null}
    </div>
  );
}
