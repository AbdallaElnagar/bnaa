// Approved Benaa logo: building under construction + crane + blueprint
// lines. Plain <img> (not next/image) so it also renders from the
// service-worker cache on the offline page.
export default function Logo({ size = 40, className = '' }: { size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/logo.png"
      alt="بنّاء — Benaa"
      width={size}
      height={size}
      className={`shrink-0 rounded-lg ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
