import { Download } from "./components/Download";
import { Faq } from "./components/Faq";
import { Features } from "./components/Features";
import { Footer } from "./components/Footer";
import { Hero } from "./components/Hero";
import { Nav } from "./components/Nav";
import { Reviews } from "./components/Reviews";
import { Updates } from "./components/Updates";
import { WhyLatex } from "./components/WhyLatex";

/**
 * The page.
 *
 * Section order is deliberate: the promise (hero), what it does (features), why
 * it is different (why), what people say (reviews — honest while empty), what
 * changed lately (updates), the questions that decide a download (FAQ), and then
 * the download itself. Each section is a real landmark with its own heading, so
 * the document outline is meaningful without any ARIA scaffolding.
 */
export function App() {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <Nav />

      <main id="main">
        <Hero />
        <Features />
        <WhyLatex />
        <Reviews />
        <Updates />
        <Faq />
        <Download />
      </main>

      <Footer />
    </>
  );
}
