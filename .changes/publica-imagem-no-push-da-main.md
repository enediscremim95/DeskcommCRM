---
impacto: nada_mudou
secao: corrigido
titulo: O push na main volta a enviar as imagens para o registro
---

Um push na main compilava app, worker e scheduler e não os enviava. Quem tentava baixar a imagem recebia não encontrado. Agora o push na main e a tag de versão enviam as três imagens. O pull request continua só compilando.
