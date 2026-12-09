import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DragScroll } from "./drag-scroll";

function mouse(type: string, x: number, y: number, buttons = type === "pointerup" ? 0 : 1) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    buttons,
  });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event;
}

describe("DragScroll", () => {
  it("segurar e arrastar para o lado rola a tabela, e soltar não clica na linha", () => {
    const aoClicar = vi.fn();
    render(
      <DragScroll className="overflow-x-auto">
        <div data-testid="linha" onClick={aoClicar}>
          linha
        </div>
      </DragScroll>,
    );
    const area = screen.getByTestId("linha").parentElement as HTMLDivElement;
    area.setPointerCapture = vi.fn();
    area.hasPointerCapture = () => true;
    area.releasePointerCapture = vi.fn();
    area.scrollLeft = 200;

    fireEvent(screen.getByTestId("linha"), mouse("pointerdown", 300, 100));
    fireEvent(area, mouse("pointermove", 220, 100));
    fireEvent(area, mouse("pointerup", 220, 100));
    fireEvent.click(screen.getByTestId("linha"));

    expect(area.scrollLeft).toBe(280);
    expect(aoClicar).not.toHaveBeenCalled();
  });

  it("preserva a rolagem ao usar a barra nativa ou soltar o mouse fora da área", () => {
    render(
      <DragScroll eixo="x">
        <div data-testid="linha">linha</div>
      </DragScroll>,
    );
    const linha = screen.getByTestId("linha");
    const area = linha.parentElement as HTMLDivElement;
    Object.defineProperty(area, "clientWidth", { value: 400 });
    Object.defineProperty(area, "clientHeight", { value: 200 });
    area.setPointerCapture = vi.fn();

    fireEvent(area, mouse("pointerdown", 150, 203));
    area.scrollLeft = 150;
    fireEvent(area, mouse("pointermove", 80, 203));
    expect(area.scrollLeft).toBe(150);

    fireEvent(linha, mouse("pointerdown", 150, 20));
    fireEvent(area, mouse("pointermove", 80, 20, 0));
    expect(area.scrollLeft).toBe(150);
    expect(area.setPointerCapture).not.toHaveBeenCalled();
  });

  it("clique sem arrastar continua funcionando", () => {
    const aoClicar = vi.fn();
    render(
      <DragScroll>
        <button type="button" onClick={aoClicar}>
          Ver anúncio
        </button>
      </DragScroll>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ver anúncio" }));
    expect(aoClicar).toHaveBeenCalledTimes(1);
  });

  it("com eixo x rola somente na horizontal", () => {
    render(
      <DragScroll eixo="x">
        <div data-testid="linha">linha</div>
      </DragScroll>,
    );
    const area = screen.getByTestId("linha").parentElement as HTMLDivElement;
    area.style.overflowY = "auto";
    Object.defineProperty(area, "scrollHeight", { configurable: true, value: 600 });
    Object.defineProperty(area, "clientHeight", { configurable: true, value: 200 });
    area.setPointerCapture = vi.fn();
    area.hasPointerCapture = () => true;
    area.releasePointerCapture = vi.fn();
    area.scrollLeft = 200;
    area.scrollTop = 100;

    fireEvent(screen.getByTestId("linha"), mouse("pointerdown", 300, 200));
    fireEvent(area, mouse("pointermove", 220, 150));
    fireEvent(area, mouse("pointerup", 220, 150));

    expect(area.scrollLeft).toBe(280);
    expect(area.scrollTop).toBe(100);
  });

  it("não inicia no seletor excluído e inicia no fundo", () => {
    render(
      <DragScroll eixo="x" naoIniciaEm="[data-quadro-card]">
        <div data-testid="card" data-quadro-card>
          card
        </div>
        <div data-testid="fundo">fundo</div>
      </DragScroll>,
    );
    const area = screen.getByTestId("fundo").parentElement as HTMLDivElement;
    area.setPointerCapture = vi.fn();
    area.hasPointerCapture = () => true;
    area.releasePointerCapture = vi.fn();
    area.scrollLeft = 100;

    fireEvent(screen.getByTestId("card"), mouse("pointerdown", 300, 100));
    fireEvent(area, mouse("pointermove", 250, 100));
    fireEvent(area, mouse("pointerup", 250, 100));
    expect(area.scrollLeft).toBe(100);

    fireEvent(screen.getByTestId("fundo"), mouse("pointerdown", 300, 100));
    fireEvent(area, mouse("pointermove", 250, 100));
    fireEvent(area, mouse("pointerup", 250, 100));
    expect(area.scrollLeft).toBe(150);
  });

  it("mantém xy como padrão e rola a própria área na vertical", () => {
    render(
      <DragScroll>
        <div data-testid="linha">linha</div>
      </DragScroll>,
    );
    const area = screen.getByTestId("linha").parentElement as HTMLDivElement;
    area.style.overflowY = "auto";
    Object.defineProperty(area, "scrollHeight", { configurable: true, value: 600 });
    Object.defineProperty(area, "clientHeight", { configurable: true, value: 200 });
    area.setPointerCapture = vi.fn();
    area.hasPointerCapture = () => true;
    area.releasePointerCapture = vi.fn();
    area.scrollTop = 100;

    fireEvent(screen.getByTestId("linha"), mouse("pointerdown", 100, 200));
    fireEvent(area, mouse("pointermove", 100, 150));
    fireEvent(area, mouse("pointerup", 100, 150));

    expect(area.scrollTop).toBe(150);
  });
});
