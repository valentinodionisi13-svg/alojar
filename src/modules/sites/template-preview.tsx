import { TEMPLATE_LOOK, type TemplateKey } from "./templates";

/** A small drawing of how each template looks, so a client can choose by seeing it. Decorative only. */
export function TemplatePreview({ template }: { template: TemplateKey }) {
  const c = TEMPLATE_LOOK[template];
  const bar = (w: string, color = c.ink, h = "h-1") => <div className={`${h} rounded-full`} style={{ width: w, backgroundColor: color, opacity: 0.8 }} />;
  const photo = (extra = "") => <div className={`rounded-[3px] ${extra}`} style={{ backgroundColor: c.main, opacity: 0.55 }} />;

  let body;
  switch (template) {
    case "cabanas":
      body = (
        <>
          <div className="flex flex-col justify-end gap-1 p-2" style={{ backgroundColor: c.main, height: "46%" }}>
            {bar("55%", "#fff", "h-1.5")}
            {bar("35%", "#fff")}
          </div>
          <div className="grid flex-1 grid-cols-3 gap-1.5 p-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex flex-col gap-1">
                <div className="flex-1 rounded-[3px]" style={{ backgroundColor: i === 1 ? c.second : c.main, opacity: 0.6 }} />
                {bar("80%")}
              </div>
            ))}
          </div>
        </>
      );
      break;
    case "costa":
      body = (
        <>
          <div className="flex flex-col justify-end gap-1 p-2" style={{ backgroundColor: c.main, height: "34%" }}>
            {bar("50%", "#fff", "h-1.5")}
          </div>
          <div className="flex flex-1 flex-col gap-1.5 p-2">
            {[0, 1].map((i) => (
              <div key={i} className="flex flex-1 gap-1.5">
                {photo("w-[45%]")}
                <div className="flex flex-1 flex-col justify-center gap-1">
                  {bar("70%")}
                  {bar("45%", c.main)}
                </div>
              </div>
            ))}
          </div>
        </>
      );
      break;
    case "urbano":
      body = (
        <>
          <div className="flex items-center gap-1.5 p-2" style={{ height: "30%" }}>
            <div className="flex flex-1 flex-col gap-1">
              {bar("70%", c.ink, "h-1.5")}
              {bar("45%")}
            </div>
            <div className="h-4 w-8 rounded-full" style={{ backgroundColor: c.main }} />
          </div>
          <div className="flex flex-1 flex-col gap-1 px-2 pb-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex flex-1 items-center justify-between rounded-[3px] px-1.5" style={{ backgroundColor: i % 2 ? "transparent" : c.second }}>
                {bar("40%")}
                {bar("18%", c.main)}
              </div>
            ))}
          </div>
        </>
      );
      break;
    case "hostel":
      body = (
        <>
          <div className="flex flex-col justify-center gap-1 p-2" style={{ backgroundColor: c.main, height: "38%" }}>
            {bar("65%", "#fff", "h-2")}
            {bar("40%", "#fff")}
          </div>
          <div className="grid flex-1 grid-cols-2 gap-1.5 p-2">
            {["#ffd23f", "#ffffff", "#ffffff", "#ffd23f"].map((bg, i) => (
              <div key={i} className="flex items-center gap-1 rounded-[3px] border-2 px-1" style={{ backgroundColor: bg, borderColor: c.ink }}>
                {bar("55%")}
              </div>
            ))}
          </div>
        </>
      );
      break;
    case "departamentos":
      body = (
        <>
          <div className="flex flex-col justify-center gap-1 p-2" style={{ height: "28%" }}>
            {bar("55%", c.ink, "h-1.5")}
            {bar("35%")}
          </div>
          <div className="grid flex-1 grid-cols-2 gap-1.5 p-2 pt-0">
            {[0, 1].map((i) => (
              <div key={i} className="flex flex-col gap-1 rounded-[5px] p-1" style={{ backgroundColor: c.second }}>
                {photo("flex-1")}
                {bar("70%")}
                <div className="flex gap-0.5">
                  {[0, 1, 2].map((d) => (
                    <div key={d} className="size-1.5 rounded-full" style={{ backgroundColor: c.main }} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      );
      break;
    case "boutique":
      body = (
        <>
          <div className="flex flex-col items-center justify-center gap-1 p-2" style={{ backgroundColor: c.main, height: "36%" }}>
            {bar("45%", c.bg, "h-1.5")}
            {bar("28%", c.second)}
          </div>
          <div className="flex flex-1 flex-col gap-1.5 p-2">
            {photo("flex-1")}
            <div className="flex justify-between">
              {bar("38%")}
              {bar("18%", c.main)}
            </div>
          </div>
        </>
      );
      break;
  }

  return (
    <div aria-hidden="true" className="flex aspect-[4/3] w-full flex-col overflow-hidden rounded-control border border-black/10" style={{ backgroundColor: c.bg }}>
      <div className="flex shrink-0 items-center justify-between px-2 py-1">
        <div className="h-1.5 w-6 rounded-full" style={{ backgroundColor: c.main }} />
        <div className="flex gap-1">
          <div className="h-1 w-3 rounded-full" style={{ backgroundColor: c.ink, opacity: 0.4 }} />
          <div className="h-1 w-3 rounded-full" style={{ backgroundColor: c.ink, opacity: 0.4 }} />
        </div>
      </div>
      {body}
    </div>
  );
}
