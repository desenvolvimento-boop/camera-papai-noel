# Câmera Papai Noel

Abre a webcam em tela cheia e coloca, em tempo real, gorro, barba e bigode de Papai Noel em cada pessoa que entrar no quadro, mesmo de lado. O efeito acompanha a cabeça. Até seis pessoas ao mesmo tempo.

Tudo roda no navegador. A imagem da câmera não é enviada a um servidor. É preciso internet na primeira abertura para baixar o MediaPipe (modelos e WebAssembly) de um CDN.

A câmera só funciona em **localhost** ou **HTTPS**.

## Como abrir neste computador

Na pasta do projeto:

```bash
npx --yes serve .
```

ou:

```bash
python3 -m http.server 8741
```

Abra o endereço que o terminal mostrar, por exemplo `http://localhost:3000` ou `http://localhost:8741`.

1. Clique em **Ligar câmera** e permita o acesso.
2. Entre no quadro. Não precisa olhar direto para a câmera.
3. Clique em **Tirar foto** para baixar um PNG com o efeito e a neve.

Dá para publicar a pasta como site estático. Não há etapa de build.

## Limitações

- Sem internet, o efeito não carrega (os modelos vêm do CDN). A câmera em si continua local.
- O reconhecimento funciona melhor de frente, com luz no rosto. De perfil, com o rosto tampado, muito longe ou muito escuro, a pessoa pode não ser detectada.
- Só há gorro, barba e bigode. Não há roupa.
- As texturas são fotografias. De perfil muito fechado a barba pode esticar, porque o modelo de rosto foi treinado mais de frente. Um detector mais simples cobre o caso em que os pontos do rosto falham.
- Até seis pessoas. Cada uma guarda o próprio efeito por um instante se sair do quadro.
- A câmera continua fluida mesmo enquanto o reconhecimento trabalha. Sem GPU, o efeito pode acompanhar o movimento com um pequeno atraso.
- Acrescente `?debug=1` no endereço para ver os quadros por segundo, o tempo da detecção e quantos rostos foram encontrados.
- A imagem é espelhada, como um espelho.
- Navegadores sem WebAssembly não rodam o efeito.
