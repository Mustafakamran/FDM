import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FilterMenu, type FilterOption } from "./FilterMenu";

const options: FilterOption[] = [
  { value: "", label: "All drives" },
  { value: "drive_a", label: "Photography", group: "Google Drive" },
  { value: "dropbox_t", label: "Tommy", group: "Dropbox" },
  { value: "__shared", label: "Shared Drives", group: "More", children: [
    { value: "teamdrive_aloha", label: "Aloha Media X Rafay" },
    { value: "teamdrive_iceland", label: "Iceland Workshop 2023" },
  ] },
];

describe("FilterMenu", () => {
  it("groups drives under headings and opens Shared Drives as a submenu", () => {
    const onChange = vi.fn();
    render(<FilterMenu label="Drive" icon={null} value="" options={options} on={false} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /Drive:/ }));
    expect(screen.getByText("Google Drive")).toBeTruthy();
    expect(screen.getByText("Dropbox")).toBeTruthy();
    expect(screen.queryByText("Aloha Media X Rafay")).toBeNull(); // inside the submenu
    fireEvent.click(screen.getByRole("menuitem", { name: /Shared Drives/ }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Aloha Media X Rafay/ }));
    expect(onChange).toHaveBeenCalledWith("teamdrive_aloha");
  });

  it("shows the chosen shared drive on the button", () => {
    render(<FilterMenu label="Drive" icon={null} value="teamdrive_iceland" options={options} on onChange={() => {}} />);
    expect(screen.getByRole("button", { name: /Drive: Iceland Workshop 2023/ })).toBeTruthy();
  });
});
