import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

import { FiltroDeQualificacao } from "./FiltroDeQualificacao";

describe("filtro de qualificação", () => {
  it("abre sem nota e as cinco estrelas, sem depender dos leads da página", async () => {
    const user = userEvent.setup();
    render(<FiltroDeQualificacao value={undefined} onChange={vi.fn()} />);

    await user.click(screen.getByTestId("filtro-qualificacao"));

    const itens = (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
    expect(itens).toEqual(["Todas", "Não informado", "★ 1", "★ 2", "★ 3", "★ 4", "★ 5"]);
  });
});
