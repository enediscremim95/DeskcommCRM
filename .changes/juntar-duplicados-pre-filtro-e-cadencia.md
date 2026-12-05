---
impacto: nada_mudou
secao: corrigido
titulo: A junção automática de duplicados volta a terminar, e o scheduler nasce com a cadência de produção
---

`fn_juntar_duplicados_recentes` testava se cada um dos ~9,7 mil negócios abertos estava vazio antes de agrupar, e a passada estourava o timeout de 8 s do PostgREST (57014) em quase toda rodada. A migration 0324 só testa os grupos que têm um par aberto dentro da janela: mesmos candidatos, consulta ~13 vezes mais rápida.

O entrypoint do scheduler passa a ter a cadência que roda em produção desde 01/12 (antes ela só existia num arquivo montado por cima da imagem), com a junção nos minutos 11 e 41. O scheduler ganha `mem_limit: 64m`.
