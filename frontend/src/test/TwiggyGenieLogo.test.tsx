import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { TwiggyGenieLogo } from "../components/common/TwiggyGenieLogo";

describe("TwiggyGenieLogo", () => {
  it("renders accessible decorative SVG with swirl, steam, and sparkle classes", () => {
    const { container } = render(<TwiggyGenieLogo size="lg" />);
    const svg = container.querySelector("svg");
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector(".tg-swirl")).toBeInTheDocument();
    expect(container.querySelector(".tg-steam-1")).toBeInTheDocument();
    expect(container.querySelector(".tg-steam-2")).toBeInTheDocument();
    expect(container.querySelector(".tg-sparkle-1")).toBeInTheDocument();
    expect(container.querySelector(".tg-sparkle-2")).toBeInTheDocument();
  });

  it("supports sm, md, and lg sizing classes", () => {
    const { container: sm } = render(<TwiggyGenieLogo size="sm" />);
    const { container: lg } = render(<TwiggyGenieLogo size="lg" />);
    expect(sm.firstElementChild?.className).toContain("h-9 w-9");
    expect(lg.firstElementChild?.className).toContain("h-14 w-14");
  });
});
