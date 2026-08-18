import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TERMS_VERSION } from "@/core/terms";
import { hasAgreed, useAgreement } from "@/state/agreement";
import { Agreement } from "@/ui/Agreement";

const KEY = "trailsight-terms";
const enter = () => screen.getByRole<HTMLButtonElement>("button", { name: "Agree and enter" });

beforeEach(() => {
  localStorage.clear();
  useAgreement.setState({ agreement: null });
});
afterEach(cleanup);

describe("the agreement", () => {
  it("lets nobody in before the box is ticked", () => {
    render(<Agreement theme="light" />);
    expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
    expect(enter().disabled).toBe(true);
    fireEvent.click(enter());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(hasAgreed(useAgreement.getState())).toBe(false);
  });

  it("keeps the version and the time", () => {
    render(<Agreement theme="light" />);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(enter());
    const { agreement } = JSON.parse(localStorage.getItem(KEY)!).state;
    expect(agreement.version).toBe(TERMS_VERSION);
    expect(Date.now() - Date.parse(agreement.at)).toBeLessThan(5000);
  });

  it("asks again when the terms have changed", async () => {
    const old = { version: "2020-01-01", at: "2020-01-02T10:00:00.000Z" };
    localStorage.setItem(KEY, JSON.stringify({ state: { agreement: old }, version: 0 }));
    await useAgreement.persist.rehydrate();
    expect(hasAgreed(useAgreement.getState())).toBe(false);
  });

  it("ignores a stored value that makes no sense", async () => {
    localStorage.setItem(KEY, JSON.stringify({ state: { agreement: true }, version: 0 }));
    await useAgreement.persist.rehydrate();
    expect(useAgreement.getState().agreement).toBeNull();
  });
});
