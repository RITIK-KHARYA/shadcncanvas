import { useState, useRef, useEffect } from "react";
import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";

import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Download,
  Menu,
  Plus,
  Search,
  X,
} from "lucide-react";
import { sorting, convergence, replication } from "./machines.js";
import "./landing.css";

const GITHUB = "https://github.com/RITIK-KHARYA/shadcncanvas";
const RELEASES = `${GITHUB}/releases`;
const BUILDER = "/app";

const product = {
  name: "Shadcn Canvas",
  description:
    "A visual canvas for shadcn/ui. Drag real components, wire their behavior, validate with Zod, and export React you own.",
};

/* ------------------------------------------------------------------ */
/* primitives                                                          */
/* ------------------------------------------------------------------ */

function LogoMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <rect width="8" height="8" fill="currentColor" />
      <rect x="12" width="8" height="8" fill="currentColor" />
      <rect y="12" width="8" height="8" fill="currentColor" />
      <rect x="12" y="12" width="8" height="8" fill="#F26B0F" />
      <rect x="8" y="8" width="4" height="4" fill="currentColor" />
    </svg>
  );
}

function Brand() {
  return (
    <Link className="brand" to="/">
      <LogoMark size={23} /> Shadcn Canvas
    </Link>
  );
}

function Nav() {
  const [open, setOpen] = useState(false);
  return (
    <header
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <Brand />
      <nav id="site-links" data-open={open} onClick={() => setOpen(false)}>
        <a href="#canvas">Features</a>
        <a href="#components">Playground</a>
        <a href="#flow">Type checks</a>
        <a href={RELEASES} target="_blank" rel="noreferrer">
          Changelog <ArrowUpRight size={14} />
        </a>
      </nav>
      <div className="actions">
        <a className="source" href={GITHUB} target="_blank" rel="noreferrer">
          GitHub <ArrowUpRight size={15} />
        </a>
        <Link className="primary" to={BUILDER}>
          Open builder <ArrowRight size={16} />
        </Link>
        <button
          className="menu"
          aria-label="Toggle navigation"
          aria-expanded={open}
          aria-controls="site-links"
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
      </div>
    </header>
  );
}

function Hero() {
  return (
    <section className="hero">
      <h1>
        Build visually. <span>Ship React.</span>
      </h1>
      <p>
        Arrange shadcn/ui components on a canvas, connect their behavior, and
        export editable React code.
      </p>
    </section>
  );
}

const studies = [
  {
    draw: sorting,
    title: "Compose.",
    sub: "Real components.",
    text: "Drag a button, input, or form onto the canvas and edit its props in place.",
  },
  {
    draw: convergence,
    title: "Connect.",
    sub: "Typed edges.",
    text: "Wire events to actions. The canvas checks that the data types match as you connect them.",
  },
  {
    draw: replication,
    title: "Export.",
    sub: "React code.",
    text: "Turn your graph into React and TypeScript files you can edit in your own project.",
  },
];

function Machine({ draw }: { draw: typeof sorting }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false,
      frame = 0;
    const start = performance.now();
    function paint(now: number) {
      if (!ctx) return;
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = "#060707";
      ctx.fillRect(0, 0, 612, 530);
      draw(ctx, reduced.matches ? 0 : (now - start) / 1000);
      if (visible && !reduced.matches) frame = requestAnimationFrame(paint);
    }
    function update() {
      cancelAnimationFrame(frame);
      if (visible) paint(performance.now());
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    observer.observe(canvas);
    reduced.addEventListener("change", update);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      reduced.removeEventListener("change", update);
    };
  }, [draw]);
  return <canvas aria-hidden="true" ref={ref} width={1224} height={1060} />;
}

function Features() {
  return (
    <section className="studies" tabIndex={0} id="canvas" aria-label="Features">
      {studies.map(({ draw, title, sub, text }) => (
        <article key={title}>
          <Machine draw={draw} />
          <div>
            <h2>
              {title} <span>{sub}</span>
            </h2>
            <p>{text}</p>
          </div>
        </article>
      ))}
    </section>
  );
}

const parts = {
  Input:
    '<Input id="email" name="email" type="email" placeholder="Email address" required />',
  Button: '<Button type="submit">Subscribe</Button>',
  Label: "<Label>Email address</Label>",
  Checkbox: '<Checkbox name="updates" aria-label="Product updates" />',
};

type Part = keyof typeof parts;
const palette = Object.keys(parts) as Part[];

function Scene() {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Part[]>(["Input", "Button"]);
  const [source, setSource] = useState(false);
  const [resolution, setResolution] = useState<"fixed" | "ignored" | null>(
    null,
  );
  const matches = palette.filter((key) =>
    key.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const ordered = (["Label", "Input", "Checkbox", "Button"] as const).filter(
    (key) => chosen.includes(key),
  );
  const code =
    ordered
      .map(
        (key) =>
          "import { " +
          key +
          ' } from "@/components/ui/' +
          key.toLowerCase() +
          '";',
      )
      .join("\n") +
    '\n\nexport function Signup() {\n  return (\n    <form className="grid gap-4">\n' +
    ordered
      .map(
        (key) =>
          "      " +
          (key === "Label" && chosen.includes("Input")
            ? parts.Label.replace("<Label>", '<Label htmlFor="email">')
            : parts[key]),
      )
      .join("\n") +
    "\n    </form>\n  );\n}\n";
  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([code], { type: "text/plain" }));
    link.download = "Signup.tsx";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return (
    <>
      <section className="lab" id="components">
        <div>
          <h2>Try the canvas.</h2>
          <p>
            Add or remove components to see how a sign-up form translates into
            JSX.
          </p>
          <label className="search">
            <Search size={17} />
            <input
              type="search"
              aria-label="Search components"
              placeholder="Search components"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="palette">
            {matches.map((key) => {
              const active = chosen.includes(key);
              return (
                <button
                  key={key}
                  aria-pressed={active}
                  onClick={() =>
                    setChosen(
                      active
                        ? chosen.filter((k) => k !== key)
                        : [...chosen, key],
                    )
                  }
                >
                  {active ? <Check size={15} /> : <Plus size={15} />}
                  {key}
                </button>
              );
            })}
            {!matches.length && <p role="status">No matching components.</p>}
          </div>
        </div>
        <div className="workbench">
          <div className="bar">
            <button aria-pressed={!source} onClick={() => setSource(false)}>
              Nodes
            </button>
            <button aria-pressed={source} onClick={() => setSource(true)}>
              Signup.tsx
            </button>
            <button onClick={download} aria-label="Download Signup.tsx">
              <Download size={16} /> Download
            </button>
          </div>
          {source ? (
            <pre>
              <code>{code}</code>
            </pre>
          ) : (
            <div className="graph">
              {!ordered.length && <p>Choose a component to begin.</p>}
              {ordered.map((key) => (
                <button
                  key={key}
                  className="unit"
                  onClick={() => setChosen(chosen.filter((k) => k !== key))}
                  aria-label={"Remove " + key}
                >
                  <i />
                  {key}
                  <small>
                    {
                      {
                        Input: "email",
                        Button: "submit",
                        Label: "Email address",
                        Checkbox: "updates",
                      }[key]
                    }
                  </small>
                  <X size={14} />
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
      <section className="lab" id="flow">
        <div>
          <h2>Check the connection.</h2>
          <p>
            The API returns a number, but the input expects text. Convert the
            value or leave the two nodes disconnected.
          </p>
        </div>
        <div className="edge">
          <div className="pair">
            <code>API · number</code>
            <span>
              {resolution === "fixed"
                ? "String()"
                : resolution === "ignored"
                  ? "×"
                  : "?"}
            </span>
            <code>Input · string</code>
          </div>
          <div className="decision">
            <p role="status">
              {resolution === "fixed"
                ? "Connected as text"
                : resolution === "ignored"
                  ? "Connection skipped"
                  : "Type mismatch"}
            </p>
            {resolution ? (
              <button onClick={() => setResolution(null)}>Reset</button>
            ) : (
              <>
                <button onClick={() => setResolution("fixed")}>Fix</button>
                <button onClick={() => setResolution("ignored")}>Ignore</button>
              </>
            )}
          </div>
        </div>
      </section>
    </>
  );
}

function FinalCta() {
  return (
    <section className="finish" id="export">
      <h2>
        From canvas <span>to code.</span>
      </h2>
      <Link className="primary" to={BUILDER}>
        Open builder <ArrowRight size={18} />
      </Link>
    </section>
  );
}

function Footer() {
  return (
    <footer>
      <Brand />
      <a href="#flow">Type checks</a>
      <a className="source" href={GITHUB} target="_blank" rel="noreferrer">
        GitHub <ArrowUpRight size={15} />
      </a>
    </footer>
  );
}
export function LandingV2() {
  return (
    <>
      <Helmet>
        <title>Shadcn Canvas — Visual Canvas for shadcn/ui</title>
        <meta name="description" content={product.description} />
        <meta name="robots" content="index, follow" />
        <link rel="canonical" href="https://shadcncanvas.vercel.app/" />
        <meta property="og:url" content="https://shadcncanvas.vercel.app/" />
        <meta
          property="og:title"
          content="Shadcn Canvas — Visual Canvas for shadcn/ui"
        />
        <meta property="og:description" content={product.description} />
        <meta
          name="twitter:title"
          content="Shadcn Canvas — Visual Canvas for shadcn/ui"
        />
        <meta name="twitter:description" content={product.description} />
        <script type="application/ld+json">
          {JSON.stringify({
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            name: product.name,
            applicationCategory: "DeveloperApplication",
            operatingSystem: "Web",
            url: "https://shadcncanvas.vercel.app/",
            description: product.description,
            offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
            author: {
              "@type": "Person",
              name: "Ritik Kharya",
              url: "https://github.com/RITIK-KHARYA",
            },
          })}
        </script>
      </Helmet>

      <div className="glyph-home">
        <Nav />
        <main>
          <Hero />
          <Features />
          <Scene />

          <FinalCta />
        </main>
        <Footer />
      </div>
    </>
  );
}
