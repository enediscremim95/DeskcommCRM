/**
 * PUSH NA MAIN ENVIA A IMAGEM. PULL REQUEST SÓ COMPILA.
 *
 * Medido no run da main `765223f`: o build-push-action logou "No output
 * specified" e o `docker pull` no GHCR respondeu not found. A causa era
 * `push: event_name == 'push' && ref_type == 'tag'`. Push de branch não é
 * tag, então a main compilava e descartava. Tag semver continua enviando;
 * pull request continua sem push.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const wf = readFileSync(join(RAIZ, ".github/workflows/publish-image.yml"), "utf8");

/** Do cabeçalho do job até o próximo job, só dentro de `jobs:`. */
function job(nome: string): string {
  const linhas = wf.split("\n");
  const iJobs = linhas.findIndex((l) => /^jobs:\s*$/.test(l));
  if (iJobs === -1) return "";
  const i = linhas.findIndex((l, n) => n > iJobs && l === `  ${nome}:`);
  if (i === -1) return "";
  const fim = linhas.findIndex((l, n) => n > i && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l));
  return linhas.slice(i, fim === -1 ? undefined : fim).join("\n");
}

function passoDeEnvio(corpo: string): string {
  const inicio = corpo.indexOf("Build e push (imagem genérica — sem segredos)");
  if (inicio < 0) return "";
  return corpo.slice(inicio);
}

describe("publicar imagem no GHCR", () => {
  const publicar = job("build-and-push");
  const envio = passoDeEnvio(publicar);

  it("o job de publicação existe e cobre app, worker e scheduler", () => {
    expect(publicar.length, "job build-and-push sumiu").toBeGreaterThan(200);
    for (const imagem of ["deskcommcrm", "deskcomm-worker", "deskcomm-scheduler"]) {
      expect(publicar, `a matriz não publica ${imagem}`).toContain(`name: ${imagem}`);
    }
  });

  it("push na main e em tag enviam; pull request não", () => {
    expect(envio, "o passo de envio sumiu").toContain("docker/build-push-action");
    expect(envio).toMatch(/push:\s*\$\{\{\s*github\.event_name == 'push'\s*\}\}/);
    expect(
      envio,
      "exigir ref_type == tag faz o push da main compilar e descartar a imagem",
    ).not.toMatch(/ref_type == 'tag'/);
  });

  it("controle negativo: voltar a exigir tag cega o detector", () => {
    const sabotado = envio.replace(
      "push: ${{ github.event_name == 'push' }}",
      "push: ${{ github.event_name == 'push' && github.ref_type == 'tag' }}",
    );
    expect(sabotado).not.toBe(envio);
    expect(sabotado).toMatch(/ref_type == 'tag'/);
    expect(sabotado).not.toMatch(/push:\s*\$\{\{\s*github\.event_name == 'push'\s*\}\}/);
  });

  it("as tags são sha curto, main/latest e semver quando a ref é tag", () => {
    expect(publicar).toContain("type=sha,format=short,prefix=");
    expect(publicar).toContain("type=ref,event=branch");
    expect(publicar).toContain("type=semver,pattern={{version}}");
    expect(publicar).toContain("type=raw,value=latest,enable=${{ github.ref_type == 'branch' && github.ref_name == 'main' }}");
  });

  it("o envio autentica no ghcr.io com o token do GitHub e pede packages: write", () => {
    expect(publicar).toMatch(/^ {6}packages: write$/m);
    expect(publicar).toContain("registry: ${{ env.REGISTRY }}");
    expect(publicar).toContain("password: ${{ secrets.GITHUB_TOKEN }}");
    expect(publicar).toMatch(/if: github\.event_name == 'push'/);
  });

  it("pushes da mesma ref publicam em fila, sem cancelar quem já roda", () => {
    expect(wf).toMatch(
      /^concurrency:\n(?:\s+#.*\n)*\s+group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event_name == 'push' && github\.ref \|\| github\.run_id \}\}\n\s+cancel-in-progress: false$/m,
    );
  });

  it("o smoke do app continua sem push", () => {
    const smoke = job("imagem-do-app-sobe");
    expect(smoke).toMatch(/push:\s*false/);
  });
});
