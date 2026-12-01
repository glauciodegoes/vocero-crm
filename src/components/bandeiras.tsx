/** Bandeiras SVG reais (sem emojis). Proporção 3:2, bordas arredondadas. */
import type { ReactNode } from "react";

type P = { className?: string };
const base = (children: ReactNode, title: string, className?: string) => (
  <svg viewBox="0 0 30 20" role="img" aria-label={title} className={className} focusable="false">
    <clipPath id="bandeira-clip"><rect width="30" height="20" rx="3" /></clipPath>
    <g clipPath="url(#bandeira-clip)">{children}</g>
  </svg>
);
export function BandeiraBR({ className }: P) {
  return base(
    <>
      <rect width="30" height="20" fill="#009c3b" />
      <polygon points="15,2.5 27.5,10 15,17.5 2.5,10" fill="#ffdf00" />
      <circle cx="15" cy="10" r="4.6" fill="#002776" />
      <path d="M10.9 9.2 Q15 7.4 19.1 9.6" stroke="#fff" strokeWidth="0.6" fill="none" />
    </>,
    "Bandeira do Brasil", className
  );
}
export function BandeiraES({ className }: P) {
  return base(
    <>
      <rect width="30" height="20" fill="#c60b1e" />
      <rect y="5" width="30" height="10" fill="#ffc400" />
    </>,
    "Bandeira da Espanha", className
  );
}
export function BandeiraUS({ className }: P) {
  const stripes = Array.from({ length: 7 }, (_, i) => (
    <rect key={i} y={i * (20 / 7)} width="30" height={20 / 7} fill={i % 2 === 0 ? "#b22234" : "#fff"} />
  ));
  return base(
    <>
      {stripes}
      <rect width="13" height="10.8" fill="#3c3b6e" />
      {Array.from({ length: 9 }, (_, r) =>
        Array.from({ length: r % 2 === 0 ? 5 : 4 }, (_, c) => (
          <circle key={`${r}-${c}`} cx={1.4 + (r % 2 === 0 ? c : c + 0.5) * 2.4} cy={1.2 + r * 1.1} r="0.42" fill="#fff" />
        ))
      )}
    </>,
    "Bandeira dos Estados Unidos", className
  );
}
export function BandeiraIdioma({ idioma, className }: { idioma: "pt-BR" | "es-ES" | "en-US"; className?: string }) {
  if (idioma === "pt-BR") return <BandeiraBR className={className} />;
  if (idioma === "es-ES") return <BandeiraES className={className} />;
  return <BandeiraUS className={className} />;
}
