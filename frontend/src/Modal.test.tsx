import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Modal from "./components/Modal";

describe("Modal", () => {
  it("kennzeichnet den ganzen Hintergrund als Dialog, nicht nur das Panel", () => {
    const html = renderToStaticMarkup(
      <Modal title="Testdialog" onClose={() => {}}>
        Inhalt
      </Modal>,
    );
    const outerTag = html.slice(0, html.indexOf(">") + 1);
    expect(outerTag).toContain("fixed inset-0");
    expect(outerTag).toContain('role="dialog"');
    expect(outerTag).toContain('aria-modal="true"');
    expect(outerTag).toContain('aria-label="Testdialog"');
    expect(html.match(/role="dialog"/g)).toHaveLength(1);
  });
});
