import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const entrar = vi.hoisted(() => vi.fn(async () => ({ error: "invalid_credentials" as const })));

vi.mock("@/app/actions/auth/signInWithPassword", () => ({
  signInWithPassword: entrar,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

import { LoginForm } from "@/components/auth/LoginForm";

describe("entrar no primeiro clique", () => {
  beforeEach(() => {
    entrar.mockClear();
  });

  it("lê e-mail e senha que o navegador preencheu sem disparar onChange", async () => {
    render(<LoginForm />);
    const email = screen.getByLabelText("Email") as HTMLInputElement;
    const senha = screen.getByLabelText("Senha") as HTMLInputElement;
    email.value = "pessoa@exemplo.com";
    senha.value = "senha-longa";

    fireEvent.submit(email.closest("form")!);

    await waitFor(() =>
      expect(entrar).toHaveBeenCalledWith(
        { email: "pessoa@exemplo.com", password: "senha-longa" },
        undefined,
      ),
    );
  });
});
