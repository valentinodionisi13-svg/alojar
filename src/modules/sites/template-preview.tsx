import { TEMPLATE_LOOK, type TemplateKey } from "./templates";

type Kind = "forest" | "sea" | "city" | "room";

/** A small landscape drawn in SVG so the previews show something that looks like a photo. */
function Photo({ x, y, w, h, kind, id }: { x: number; y: number; w: number; h: number; kind: Kind; id: string }) {
  const scene = {
    forest: { sky: "#cfe3d6", far: "#7aa58f", near: "#2f6f62", sun: "#f3d27a" },
    sea: { sky: "#cfe8f8", far: "#6fb3e0", near: "#1f6fb2", sun: "#fff1b8" },
    city: { sky: "#e4def5", far: "#a59bd0", near: "#5b4a9a", sun: "#ffffff" },
    room: { sky: "#efe3cf", far: "#d6bf94", near: "#9c6b4a", sun: "#fff6e0" },
  }[kind];
  return (
    <svg x={x} y={y} width={w} height={h} viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice">
      <rect width="160" height="100" fill={scene.sky} />
      <circle cx="120" cy="28" r="13" fill={scene.sun} />
      {kind === "city" ? (
        <g fill={scene.far}>
          <rect x="14" y="40" width="22" height="60" /><rect x="40" y="26" width="26" height="74" /><rect x="70" y="48" width="20" height="52" /><rect x="94" y="34" width="24" height="66" /><rect x="122" y="50" width="26" height="50" />
        </g>
      ) : (
        <path d="M0 70 L30 40 L58 66 L90 32 L125 68 L160 48 L160 100 L0 100Z" fill={scene.far} />
      )}
      {kind === "sea" ? (
        <g><rect y="64" width="160" height="36" fill={scene.near} /><path d="M10 78h30M60 86h40M110 76h35" stroke="#fff" strokeOpacity=".6" strokeWidth="2" /></g>
      ) : kind === "room" ? (
        <g><rect y="70" width="160" height="30" fill={scene.near} /><rect x="30" y="44" width="70" height="30" rx="5" fill="#fff" /><rect x="30" y="38" width="22" height="14" rx="4" fill="#f0e6d6" /></g>
      ) : (
        <g fill={scene.near}><path d="M20 100 L38 54 L56 100Z" /><path d="M60 100 L82 44 L104 100Z" /><path d="M110 100 L128 58 L146 100Z" /></g>
      )}
      <title>{id}</title>
    </svg>
  );
}

function Field({ x, y, w, label, ink }: { x: number; y: number; w: number; label: string; ink: string }) {
  return (
    <g>
      <text x={x} y={y} fontSize="9" fill={ink} opacity=".6">{label}</text>
      <text x={x} y={y + 14} fontSize="12" fontWeight="600" fill={ink}>12 dic</text>
      <rect x={x + w - 2} y={y - 8} width="1" height="26" fill={ink} opacity=".15" />
    </g>
  );
}

function SearchBar({ x, y, w, main, ink, radius = 14, bg = "#fff" }: { x: number; y: number; w: number; main: string; ink: string; radius?: number; bg?: string }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height="44" rx={radius} fill={bg} stroke="#000" strokeOpacity=".08" />
      <Field x={x + 14} y={y + 17} w={90} label="Llegada" ink={ink} />
      <Field x={x + 110} y={y + 17} w={90} label="Salida" ink={ink} />
      <rect x={x + w - 92} y={y + 7} width="84" height="30" rx={radius > 8 ? 12 : 3} fill={main} />
      <text x={x + w - 50} y={y + 27} fontSize="12" fontWeight="700" fill="#fff" textAnchor="middle">Buscar</text>
    </g>
  );
}

function Nav({ name, ink, main, bg, font }: { name: string; ink: string; main: string; bg: string; font: string }) {
  return (
    <g fontFamily={font}>
      <rect width="480" height="36" fill={bg} />
      <text x="16" y="23" fontSize="14" fontWeight="700" fill={ink}>{name}</text>
      <text x="300" y="23" fontSize="11" fill={ink} opacity=".75">Alojamientos</text>
      <text x="380" y="23" fontSize="11" fill={ink} opacity=".75">Contacto</text>
      <circle cx="458" cy="18" r="5" fill={main} />
    </g>
  );
}

function Cards({ x, y, w, h, count, kind, ink, main, font, radius = 8, bg = "#fff", names }: { x: number; y: number; w: number; h: number; count: number; kind: Kind; ink: string; main: string; font: string; radius?: number; bg?: string; names: string[] }) {
  const gap = 12;
  const cw = (w - gap * (count - 1)) / count;
  return (
    <g fontFamily={font}>
      {Array.from({ length: count }, (_, i) => {
        const cx = x + i * (cw + gap);
        return (
          <g key={i}>
            <rect x={cx} y={y} width={cw} height={h} rx={radius} fill={bg} stroke="#000" strokeOpacity=".08" />
            <Photo x={cx + 4} y={y + 4} w={cw - 8} h={h * 0.52} kind={kind} id={names[i]} />
            <text x={cx + 8} y={y + h * 0.52 + 22} fontSize="12" fontWeight="700" fill={ink}>{names[i]}</text>
            <text x={cx + 8} y={y + h * 0.52 + 38} fontSize="11" fill={main} fontWeight="700">$ 85.000 / noche</text>
          </g>
        );
      })}
    </g>
  );
}

function Drawing({ template }: { template: TemplateKey }) {
  const c = TEMPLATE_LOOK[template];
  switch (template) {
    case "cabanas":
      return (
        <>
          <rect width="480" height="360" fill={c.bg} />
          <Nav name="Cabañas del Lago" ink={c.ink} main={c.second} bg={c.bg} font="Georgia, serif" />
          <rect y="36" width="480" height="150" fill={c.main} />
          <Photo x={0} y={36} w={480} h={150} kind="forest" id="Bosque" />
          <rect y="36" width="480" height="150" fill="#10302a" opacity=".45" />
          <text x="24" y="104" fontSize="30" fontWeight="700" fill="#fff" fontFamily="Georgia, serif">Cabañas del Lago</text>
          <text x="24" y="128" fontSize="13" fill="#fff" fontFamily="Georgia, serif">Descanso en plena montaña</text>
          <SearchBar x={24} y={162} w={432} main={c.second} ink={c.ink} />
          <Cards x={24} y={222} w={432} h={124} count={3} kind="forest" ink={c.ink} main={c.main} font="Georgia, serif" names={["Cabaña Pino", "Cabaña Lago", "Cabaña Cedro"]} />
        </>
      );
    case "costa":
      return (
        <>
          <rect width="480" height="360" fill={c.bg} />
          <Nav name="Costa Azul" ink={c.ink} main={c.main} bg="#fff" font="system-ui, sans-serif" />
          <Photo x={0} y={36} w={480} h={110} kind="sea" id="Mar" />
          <rect x="0" y="36" width="480" height="110" fill="#0d3b66" opacity=".35" />
          <text x="24" y="92" fontSize="28" fontWeight="800" fill="#fff" fontFamily="system-ui, sans-serif">Frente al mar</text>
          <SearchBar x={24} y={124} w={432} main={c.main} ink={c.ink} radius={22} />
          {[0, 1].map((i) => (
            <g key={i} fontFamily="system-ui, sans-serif">
              <rect x="24" y={188 + i * 82} width="432" height="72" rx="10" fill="#fff" stroke="#000" strokeOpacity=".08" />
              <Photo x={30} y={194 + i * 82} w={130} h={60} kind="sea" id="Depto" />
              <text x="174" y={214 + i * 82} fontSize="14" fontWeight="700" fill={c.ink}>{i ? "Dúplex con balcón" : "Cabaña frente al mar"}</text>
              <text x="174" y={232 + i * 82} fontSize="11" fill={c.ink} opacity=".7">4 personas · Wifi · Cocina</text>
              <text x="174" y={250 + i * 82} fontSize="13" fontWeight="700" fill={c.main}>$ 95.000 / noche</text>
              <rect x="388" y={208 + i * 82} width="58" height="30" rx="15" fill={c.main} />
              <text x="417" y={227 + i * 82} fontSize="11" fontWeight="700" fill="#fff" textAnchor="middle">Reservar</text>
            </g>
          ))}
        </>
      );
    case "urbano":
      return (
        <>
          <rect width="480" height="360" fill={c.bg} />
          <Nav name="Hotel Central" ink={c.ink} main={c.main} bg={c.bg} font="system-ui, sans-serif" />
          <g fontFamily="system-ui, sans-serif">
            <text x="24" y="84" fontSize="28" fontWeight="800" fill={c.ink}>Tu hotel en el centro</text>
            <text x="24" y="106" fontSize="13" fill={c.ink} opacity=".7">Habitaciones cómodas, a pasos de todo</text>
          </g>
          <SearchBar x={24} y={122} w={432} main={c.main} ink={c.ink} radius={8} bg={c.second} />
          <g fontFamily="system-ui, sans-serif">
            <text x="30" y="196" fontSize="10" fill={c.ink} opacity=".6">HABITACIÓN</text>
            <text x="250" y="196" fontSize="10" fill={c.ink} opacity=".6">PERSONAS</text>
            <text x="330" y="196" fontSize="10" fill={c.ink} opacity=".6">PRECIO</text>
            {["Individual", "Doble", "Triple", "Suite"].map((n, i) => (
              <g key={n}>
                <rect x="24" y={204 + i * 36} width="432" height="32" rx="6" fill={i % 2 ? c.bg : c.second} opacity={i % 2 ? 1 : 0.6} />
                <text x="30" y={225 + i * 36} fontSize="13" fontWeight="600" fill={c.ink}>{n}</text>
                <text x="250" y={225 + i * 36} fontSize="13" fill={c.ink}>{i + 1}</text>
                <text x="330" y={225 + i * 36} fontSize="13" fontWeight="700" fill={c.main}>$ {55 + i * 12}.000</text>
                <rect x="396" y={209 + i * 36} width="52" height="22" rx="5" fill={c.main} />
                <text x="422" y={224 + i * 36} fontSize="10" fontWeight="700" fill="#fff" textAnchor="middle">Reservar</text>
              </g>
            ))}
          </g>
        </>
      );
    case "hostel":
      return (
        <>
          <rect width="480" height="360" fill={c.bg} />
          <rect width="480" height="38" fill={c.ink} />
          <text x="16" y="25" fontSize="15" fontWeight="900" fill="#ffd23f" fontFamily="Impact, system-ui, sans-serif">HOSTEL DEL CENTRO</text>
          <rect x="24" y="56" width="432" height="86" fill={c.main} stroke={c.ink} strokeWidth="3" />
          <text x="40" y="96" fontSize="23" fontWeight="900" fill="#fff" fontFamily="Impact, system-ui, sans-serif">VIAJÁ. CONOCÉ. COMPARTÍ.</text>
          <text x="40" y="122" fontSize="13" fontWeight="700" fill="#fff" fontFamily="system-ui, sans-serif">Camas desde $ 12.000 por noche</text>
          <g fontFamily="system-ui, sans-serif">
            {[["Cama en dormi de 6", "$ 12.000", "#ffd23f"], ["Cama en dormi de 4", "$ 15.000", "#fff"], ["Habitación privada", "$ 38.000", "#fff"], ["Cama en dormi de 8", "$ 10.000", "#ffd23f"]].map(([n, p, bg], i) => {
              const x = 24 + (i % 2) * 222;
              const y = 160 + Math.floor(i / 2) * 92;
              return (
                <g key={n}>
                  <rect x={x + 4} y={y + 4} width="210" height="80" fill={c.ink} />
                  <rect x={x} y={y} width="210" height="80" fill={bg} stroke={c.ink} strokeWidth="3" />
                  <text x={x + 12} y={y + 28} fontSize="14" fontWeight="800" fill={c.ink}>{n}</text>
                  <text x={x + 12} y={y + 52} fontSize="16" fontWeight="900" fill={c.main}>{p}</text>
                  <rect x={x + 130} y={y + 50} width="68" height="24" fill={c.ink} />
                  <text x={x + 164} y={y + 66} fontSize="11" fontWeight="800" fill="#fff" textAnchor="middle">Reservar</text>
                </g>
              );
            })}
          </g>
        </>
      );
    case "departamentos":
      return (
        <>
          <rect width="480" height="360" fill={c.bg} />
          <Nav name="Deptos Palermo" ink={c.ink} main={c.main} bg={c.bg} font="system-ui, sans-serif" />
          <text x="24" y="76" fontSize="24" fontWeight="700" fill={c.ink} fontFamily="system-ui, sans-serif">Departamentos para tu estadía</text>
          <SearchBar x={24} y={92} w={432} main={c.main} ink={c.ink} radius={22} />
          {[0, 1].map((i) => {
            const x = 24 + i * 222;
            return (
              <g key={i} fontFamily="system-ui, sans-serif">
                <rect x={x} y="152" width="210" height="196" rx="16" fill="#fff" stroke="#000" strokeOpacity=".06" />
                <Photo x={x + 8} y={160} w={194} h={90} kind="room" id="Depto" />
                <text x={x + 14} y="272" fontSize="14" fontWeight="700" fill={c.ink}>{i ? "Depto 3 ambientes" : "Depto 2 ambientes"}</text>
                <text x={x + 14} y="290" fontSize="11" fill={c.ink} opacity=".7">{i ? "5 personas" : "3 personas"} · Wifi · Cocina · A/A</text>
                <text x={x + 14} y="318" fontSize="14" fontWeight="800" fill={c.main}>$ {i ? "110" : "78"}.000</text>
                <rect x={x + 130} y="300" width="70" height="28" rx="14" fill={c.main} />
                <text x={x + 165} y="318" fontSize="11" fontWeight="700" fill="#fff" textAnchor="middle">Reservar</text>
              </g>
            );
          })}
        </>
      );
    case "boutique":
      return (
        <>
          <rect width="480" height="360" fill={c.bg} />
          <g fontFamily="Georgia, serif">
            <text x="240" y="34" fontSize="20" fontWeight="700" fill={c.main} textAnchor="middle">Casa Bordó</text>
            <rect x="200" y="42" width="80" height="1.5" fill={c.main} />
            <text x="240" y="64" fontSize="11" fill={c.ink} textAnchor="middle" opacity=".8">HOTEL BOUTIQUE · SALTA</text>
          </g>
          <Photo x={24} y={78} w={432} h={170} kind="room" id="Habitación" />
          <rect x="24" y="78" width="432" height="170" fill="#3b1a22" opacity=".2" />
          <g fontFamily="Georgia, serif">
            <text x="24" y="276" fontSize="20" fontWeight="700" fill={c.ink}>Suite del Jardín</text>
            <text x="24" y="296" fontSize="12" fill={c.ink} opacity=".75">Cama king · Balcón · Desayuno incluido</text>
            <text x="24" y="330" fontSize="18" fontWeight="700" fill={c.main}>$ 140.000 / noche</text>
          </g>
          <rect x="344" y="300" width="112" height="36" fill={c.main} />
          <text x="400" y="323" fontSize="13" fontWeight="700" fill={c.bg} textAnchor="middle" fontFamily="Georgia, serif">Reservar</text>
        </>
      );
  }
}

/** A drawing of how each template looks, with real-looking names, photos and prices, so a client can choose by seeing it. */
export function TemplatePreview({ template }: { template: TemplateKey }) {
  return (
    <svg viewBox="0 0 480 360" aria-hidden="true" className="aspect-[4/3] w-full overflow-hidden rounded-control border border-black/10 bg-white">
      <Drawing template={template} />
    </svg>
  );
}
