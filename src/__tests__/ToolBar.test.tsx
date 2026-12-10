import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToolBar } from "../ToolBar";

const renderToolBar = () => {
  const props = {
    onOpen: vi.fn(),
    onPrev: vi.fn(async () => {}),
    onNext: vi.fn(async () => {}),
    onRemove: vi.fn(async () => {}),
    onToggleGrid: vi.fn(async () => {}),
  };
  render(<ToolBar {...props} />);
  return props;
};

describe("ToolBar", () => {
  it("renders a labeled button for each action", () => {
    renderToolBar();

    for (const label of [
      "Open...",
      "Toggle Grid View",
      "Prev Image",
      "Next Image",
      "Move to Trash",
    ]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
  });

  it("calls the matching handler when a button is clicked", () => {
    const props = renderToolBar();

    fireEvent.click(screen.getByRole("button", { name: "Open..." }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle Grid View" }));
    fireEvent.click(screen.getByRole("button", { name: "Prev Image" }));
    fireEvent.click(screen.getByRole("button", { name: "Next Image" }));
    fireEvent.click(screen.getByRole("button", { name: "Move to Trash" }));

    expect(props.onOpen).toHaveBeenCalledTimes(1);
    expect(props.onToggleGrid).toHaveBeenCalledTimes(1);
    expect(props.onPrev).toHaveBeenCalledTimes(1);
    expect(props.onNext).toHaveBeenCalledTimes(1);
    expect(props.onRemove).toHaveBeenCalledTimes(1);
  });
});
