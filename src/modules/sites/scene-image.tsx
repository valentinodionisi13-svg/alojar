/** A drawn scene used where a real photo is not uploaded yet. Decorative; each template has its own. */
export type SceneKind = "forest" | "sea" | "city" | "room" | "hostel";

function Defs({ id, from, to }: { id: string; from: string; to: string }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={from} />
        <stop offset="1" stopColor={to} />
      </linearGradient>
    </defs>
  );
}

function Pines({ y, color, scale = 1, xs }: { y: number; color: string; scale?: number; xs: number[] }) {
  return (
    <g fill={color}>
      {xs.map((x, i) => {
        const s = scale * (0.8 + ((i * 37) % 5) / 10);
        return <path key={x} transform={`translate(${x} ${y}) scale(${s})`} d="M0 -34 L11 -12 L5 -12 L14 4 L-14 4 L-5 -12 L-11 -12 Z M-2 4h4v8h-4Z" />;
      })}
    </g>
  );
}

function Forest() {
  return (
    <>
      <Defs id="sc-forest" from="#fde9c9" to="#cfe3d6" />
      <rect width="320" height="200" fill="url(#sc-forest)" />
      <circle cx="238" cy="58" r="44" fill="#fff3d0" opacity=".55" />
      <circle cx="238" cy="58" r="24" fill="#f6cf73" />
      <path d="M0 120 L50 70 L96 112 L150 56 L210 116 L260 78 L320 118 V200 H0Z" fill="#9dbfae" />
      <path d="M0 140 L60 98 L120 138 L180 92 L250 140 L320 104 V200 H0Z" fill="#6f9f8a" />
      <rect y="132" width="320" height="22" fill="#f4efe4" opacity=".35" />
      <Pines y={170} color="#3b7a68" scale={1.3} xs={[20, 62, 108, 250, 292]} />
      <path d="M0 168 Q80 156 160 170 T320 164 V200 H0Z" fill="#2f6f62" />
      <g transform="translate(150 150)">
        <path d="M-30 30 V4 L0 -22 L30 4 V30Z" fill="#8a5a3c" />
        <path d="M-36 6 L0 -28 L36 6 L30 8 L0 -18 L-30 8Z" fill="#5c3a26" />
        <rect x="-7" y="8" width="14" height="22" rx="2" fill="#f3d27a" />
        <rect x="14" y="8" width="9" height="9" rx="1.5" fill="#f3d27a" />
      </g>
      <Pines y={190} color="#1f4f43" scale={1.6} xs={[8, 44, 276, 312]} />
    </>
  );
}

function Sea() {
  return (
    <>
      <Defs id="sc-sea" from="#ffe3b8" to="#bfe3f7" />
      <rect width="320" height="200" fill="url(#sc-sea)" />
      <circle cx="90" cy="92" r="30" fill="#fff4c9" />
      <rect y="104" width="320" height="96" fill="#2c86c8" />
      <rect y="104" width="320" height="26" fill="#5fb0e4" />
      <rect x="62" y="108" width="56" height="5" rx="2.5" fill="#fff4c9" opacity=".8" />
      <rect x="70" y="120" width="40" height="4" rx="2" fill="#fff4c9" opacity=".6" />
      <g stroke="#fff" strokeOpacity=".7" strokeWidth="3" strokeLinecap="round" fill="none">
        <path d="M150 150 q10 -8 20 0 t20 0" /><path d="M214 132 q10 -8 20 0 t20 0" /><path d="M30 164 q10 -8 20 0 t20 0" />
      </g>
      <g transform="translate(228 84)">
        <path d="M0 -40 V12 L-26 12 Z" fill="#fff" />
        <path d="M4 -34 V12 H26 Z" fill="#ffd9a0" />
        <path d="M-32 18 H32 L24 30 H-24 Z" fill="#17324d" />
      </g>
      <path d="M0 176 Q90 160 190 178 T320 170 V200 H0Z" fill="#f2dcae" />
      <path d="M0 190 Q100 180 200 192 T320 188 V200 H0Z" fill="#e6c88c" />
    </>
  );
}

function City() {
  const lit = [[22, 70], [22, 96], [60, 50], [60, 76], [60, 102], [98, 84], [98, 110], [132, 60], [132, 86], [170, 96], [170, 122], [210, 66], [210, 92], [248, 104], [284, 80], [284, 106]];
  return (
    <>
      <Defs id="sc-city" from="#5d4a9c" to="#f3b6a2" />
      <rect width="320" height="200" fill="url(#sc-city)" />
      <circle cx="262" cy="40" r="16" fill="#fff7e0" />
      <g fill="#3a2d6b">
        <rect x="10" y="60" width="38" height="140" /><rect x="52" y="40" width="34" height="160" /><rect x="90" y="74" width="30" height="126" />
        <rect x="124" y="50" width="34" height="150" /><rect x="162" y="86" width="34" height="114" /><rect x="200" y="56" width="34" height="144" />
        <rect x="238" y="94" width="30" height="106" /><rect x="272" y="70" width="40" height="130" />
      </g>
      <g fill="#ffd27a">
        {lit.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="12" height="9" rx="1.5" />)}
      </g>
      <rect y="176" width="320" height="24" fill="#241a4a" />
      <rect y="186" width="320" height="3" fill="#ffd27a" opacity=".6" />
    </>
  );
}

function Hostel() {
  return (
    <>
      <rect width="320" height="200" fill="#ffd23f" />
      <g stroke="#fff3c9" strokeWidth="14" opacity=".55">
        <path d="M-10 40 L120 -20" /><path d="M-10 110 L190 10" /><path d="M60 200 L330 70" />
      </g>
      <circle cx="260" cy="50" r="26" fill="#e8452e" stroke="#1b1f24" strokeWidth="4" />
      <g stroke="#1b1f24" strokeWidth="4">
        <rect x="14" y="78" width="80" height="112" fill="#e8452e" /><rect x="100" y="52" width="92" height="138" fill="#fff" /><rect x="198" y="92" width="76" height="98" fill="#5b7ac7" />
      </g>
      <g fill="#1b1f24"><rect x="28" y="96" width="20" height="20" /><rect x="58" y="96" width="20" height="20" /><rect x="28" y="128" width="20" height="20" /><rect x="58" y="128" width="20" height="20" /></g>
      <g fill="#ffd23f" stroke="#1b1f24" strokeWidth="3"><rect x="114" y="68" width="22" height="26" /><rect x="152" y="68" width="22" height="26" /><rect x="114" y="106" width="22" height="26" /><rect x="152" y="106" width="22" height="26" /></g>
      <rect x="132" y="146" width="28" height="44" fill="#e8452e" stroke="#1b1f24" strokeWidth="4" />
      <g fill="#fff"><circle cx="220" cy="116" r="9" /><circle cx="248" cy="116" r="9" /><circle cx="220" cy="146" r="9" /><circle cx="248" cy="146" r="9" /></g>
      <rect y="186" width="320" height="14" fill="#1b1f24" />
    </>
  );
}

function Room() {
  return (
    <>
      <rect width="320" height="200" fill="#efe3cf" />
      <rect y="140" width="320" height="60" fill="#b98558" />
      <rect y="140" width="320" height="4" fill="#9c6b4a" />
      <g>
        <rect x="200" y="30" width="86" height="84" rx="4" fill="#9ec7e6" />
        <path d="M200 100 L238 60 L286 100 V114 H200Z" fill="#6fa58a" opacity=".85" />
        <circle cx="262" cy="52" r="9" fill="#fff2c4" />
        <rect x="200" y="30" width="86" height="84" rx="4" fill="none" stroke="#fff" strokeWidth="5" />
        <path d="M243 30 V114 M200 72 H286" stroke="#fff" strokeWidth="3" />
        <path d="M190 24 q12 40 4 96 h-14 q8 -56 -4 -96Z" fill="#d6a56a" opacity=".9" />
        <path d="M296 24 q-12 40 -4 96 h14 q-8 -56 4 -96Z" fill="#d6a56a" opacity=".9" />
      </g>
      <rect x="30" y="38" width="52" height="40" rx="3" fill="#fff" stroke="#c9b48a" strokeWidth="4" />
      <path d="M34 72 L50 52 L60 64 L68 56 L78 72Z" fill="#9dbfae" />
      <g>
        <rect x="36" y="110" width="150" height="46" rx="8" fill="#fff" />
        <rect x="36" y="94" width="26" height="62" rx="8" fill="#8a5a3c" />
        <rect x="64" y="100" width="46" height="22" rx="9" fill="#fff" stroke="#e3d7c3" strokeWidth="3" />
        <rect x="114" y="100" width="46" height="22" rx="9" fill="#fff" stroke="#e3d7c3" strokeWidth="3" />
        <path d="M70 128 H186 V156 H70Z" fill="#c8872b" opacity=".85" />
        <rect x="44" y="156" width="8" height="14" fill="#5c3a26" /><rect x="170" y="156" width="8" height="14" fill="#5c3a26" />
      </g>
      <g transform="translate(212 118)">
        <rect x="-2" y="0" width="4" height="34" fill="#5c3a26" />
        <path d="M-14 0 L14 0 L8 -20 L-8 -20Z" fill="#f3d27a" />
      </g>
      <ellipse cx="120" cy="176" rx="90" ry="10" fill="#9c6b4a" opacity=".35" />
    </>
  );
}

const SCENES = { forest: Forest, sea: Sea, city: City, room: Room, hostel: Hostel } as const;

export function SceneImage({ kind, className = "" }: { kind: SceneKind; className?: string }) {
  const Scene = SCENES[kind];
  return (
    <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className={className}>
      <Scene />
    </svg>
  );
}
