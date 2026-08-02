import type { ButtonHTMLAttributes, ReactNode } from "react";

import type { Sky } from "@/core/weather";

export function Button({
  primary = false,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  const look = primary ? "bg-accent text-accentink hover:bg-[#5dd3e5]" : "bg-wash hover:bg-line";
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-[15px] font-semibold disabled:opacity-45 ${look} ${className}`}
    />
  );
}

/** A round button with a picture. The name shows on hover and is read out. */
export function IconButton({
  name,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { name: string }) {
  return (
    <button
      type="button"
      title={name}
      aria-label={name}
      {...props}
      className="bg-wash hover:bg-line aria-pressed:bg-accent aria-pressed:text-accentink grid size-11 shrink-0 place-items-center rounded-full disabled:opacity-45 [&_svg]:size-5 [&:hover_svg]:-translate-y-px"
    />
  );
}

interface SegmentsProps<T extends string> {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  render: (id: T, text: string, isOn: boolean, choose: () => void) => ReactNode;
}

/** Equal parts with a marker that slides to the chosen one. */
export function Segments<T extends string>({ value, options, onChange, render }: SegmentsProps<T>) {
  const index = options.findIndex(([id]) => id === value);
  const width = `calc((100% - 8px) / ${options.length})`;
  return (
    <div className="bg-wash relative flex rounded-full p-1 *:relative *:min-h-9 *:min-w-0 *:flex-1 *:basis-0 *:text-[14px] *:font-semibold">
      <span
        aria-hidden="true"
        className="bg-paper absolute! inset-y-1 left-1 rounded-full shadow-sm transition-transform duration-400 ease-(--ease-out)"
        style={{ width, transform: `translateX(${Math.max(index, 0) * 100}%)` }}
      />
      {options.map(([id, text]) => render(id, text, id === value, () => onChange(id)))}
    </div>
  );
}

export function Choice<T extends string>({
  label,
  ...props
}: Omit<SegmentsProps<T>, "render"> & { label: string }) {
  const isTight = props.options.length > 4;
  return (
    <div role="group" aria-label={label}>
      <Segments
        {...props}
        render={(id, text, isOn, choose) => (
          <button
            key={id}
            type="button"
            aria-pressed={isOn}
            onClick={choose}
            className={`text-soft aria-pressed:text-ink hover:text-ink whitespace-nowrap ${isTight ? "text-[13px]! tracking-[-0.01em]" : ""}`}
          >
            {text}
          </button>
        )}
      />
    </div>
  );
}

export function Section({
  title,
  id,
  children,
}: {
  title: string;
  /** For jumping to it. */
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-14 px-5 py-5">
      <h3 className="mb-3 text-[19px] font-semibold">{title}</h3>
      {children}
    </section>
  );
}

export const Note = ({ children }: { children: ReactNode }) => (
  <p className="text-soft text-[13px] leading-snug">{children}</p>
);

export const Busy = ({ children }: { children: ReactNode }) => (
  <div role="status" className="space-y-2.5">
    <p className="text-soft text-[14px]">{children}</p>
    <div className="shimmer h-4 rounded-full" />
    <div className="shimmer h-4 w-4/5 rounded-full" />
  </div>
);

export function Problem({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div role="alert" className="border-stop border-l-4 pl-3 text-[15px]">
      <p>{error.message}</p>
      {retry && (
        <button type="button" onClick={retry} className="mt-1 underline">
          Try again
        </button>
      )}
    </div>
  );
}

const CLOUD = "M7 17h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6 10.2 3.5 3.5 0 0 0 7 17Z";

/** Weather symbols drawn for this site, on a 24 by 24 grid. */
export function SkyIcon({ sky, className = "size-7" }: { sky: Sky; className?: string }) {
  const line = { stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" } as const;
  const falling = (d: string, color: string) => (
    <path d={d} {...line} stroke={color} transform="translate(0 1)" />
  );
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      {(sky === "clear" || sky === "partly") && (
        <g transform={sky === "partly" ? "translate(5 -3) scale(.75)" : undefined}>
          <circle cx="12" cy="12" r="5" fill="#ffc53d" stroke="#d99a0b" strokeWidth="1.4" />
          <path
            d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19"
            {...line}
            stroke="#d99a0b"
          />
        </g>
      )}
      {sky !== "clear" && (
        <path
          d={CLOUD}
          fill="var(--color-wash)"
          {...line}
          transform={["rain", "snow", "storm"].includes(sky) ? "translate(0 -3)" : undefined}
        />
      )}
      {sky === "rain" && falling("M8 17l-1 3M12.500 17l-1 3M17 17l-1 3", "#1f9fc4")}
      {sky === "snow" &&
        falling("M8 18v.01M12 20v.01M16 18v.01M10 21.500v.01M14 17v.01", "#8a63b8")}
      {sky === "storm" && falling("M13 14l-3 4h3.500l-2 3.500", "#d08a00")}
      {sky === "fog" && <path d="M5 20h14M8 22.500h8" {...line} />}
    </svg>
  );
}
