// Static, deterministic contours keep the illustration identical across server and client renders.
const stars = Array.from({ length: 124 }, (_, i) => ({
  x: (i * 197 + i * i * 13) % 710 - 35,
  y: (i * 311 + i * i * 7) % 641,
}));

export default function OrbitArt({ variant }: { variant: "sun" | "signal" | "shield" | "portal" }) {
  const id = "orbit-" + variant;
  const planet = variant === "sun";
  const shield = variant === "shield";
  const portal = variant === "portal";
  return (
    <svg aria-hidden="true" focusable="false" width="100%" height="100%" viewBox="0 0 640 640" fill="none">
      <defs>
        <radialGradient id={id}>
          <stop stopColor="#ffb854" stopOpacity=".88" />
          <stop offset=".48" stopColor="#ff5900" stopOpacity=".49" />
          <stop offset="1" stopColor="#ff4300" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id + "-rim"} x2=".88" y2=".7">
          <stop stopColor="#ff5b00" stopOpacity=".17" />
          <stop offset=".35" stopColor="#ff6800" />
          <stop offset=".53" stopColor="#fff2d3" />
          <stop offset=".69" stopColor="#ff8120" />
          <stop offset="1" stopColor="#ff5e00" stopOpacity=".08" />
        </linearGradient>
        <radialGradient id={id + "-dark"} cx=".4" cy=".66" r=".72">
          <stop stopColor="#030303" />
          <stop offset=".77" stopColor="#0b0909" />
          <stop offset=".96" stopColor="#7b290a" />
          <stop offset="1" stopColor="#ff883a" />
        </radialGradient>
      </defs>
      <circle cx="320" cy="320" r="313" fill={'url(#' + id + ')'} />
      {stars.map(({ x, y }, i) => <circle key={i} cx={x} cy={y} r={i % 9 ? .8 : 1.7} fill="#ffdec1" opacity={.22 + (i % 6) / 9} />)}
      <g stroke={'url(#' + id + '-rim)'} transform="translate(320 320)">
        <circle r="267" strokeDasharray="1 11" strokeWidth="5" opacity=".58" />
        <circle r="245" opacity=".32" />
        {planet && <circle r="194" fill={'url(#' + id + '-dark)'} strokeWidth="4" />}
        {Array.from({ length: planet ? 12 : 40 }, (_, i) => (
          <ellipse key={i} rx={planet ? 335 + i * 3 : portal ? 183 + i : 202}
            ry={planet ? 47 + i * 2 : portal ? 78 + i * 2.8 : 84 + i * 1.75}
            transform={'rotate(' + (planet ? -24 + i * .58 : portal ? -44 + i * 1.25 : i * 4.5) + ')'}
            opacity={i % 7 ? .35 : .95} strokeWidth={i % 7 ? .85 : 1.6} />
        ))}
        {shield ? (
          <g strokeWidth="5" strokeLinejoin="round">
            <path d="M0-145 122-97V-8Q116 96 0 157Q-116 96-122-8V-97Z" fill="#0f0a08" />
            <path d="M0-122 101-83V-8Q95 82 0 132Z" fill="#ff67001d" stroke="none" />
            <path d="M-47 0-10 37 55-38" stroke="#fff3de" strokeLinecap="round" strokeWidth="13" />
          </g>
        ) : !planet && <circle r={portal ? 67 : 74} strokeWidth="3" fill={'url(#' + id + '-dark)'} />}
        <circle cx="173" cy="-173" r="4" fill="#fff3e7" />
        <circle cx="-245" cy="0" r="3" fill="#ff8530" />
      </g>
    </svg>
  );
}
