# Câmera Papai Noel

Abre a webcam em tela cheia e veste, em tempo real, quem aparecer de Papai Noel: gorro de veludo, barba e bigode de pelo branco, e roupa vermelha com pele e cinto. O efeito acompanha a posição, o tamanho e a inclinação da cabeça, e também os ombros quando o corpo é detectado. Funciona com mais de uma pessoa no quadro (até três).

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
2. Fique de frente, com o rosto e os ombros visíveis e o ambiente iluminado.
3. Clique em **Tirar foto** para baixar um PNG com o efeito, a neve e o “Feliz Natal!”.

Dá para publicar a pasta como site estático. Não há etapa de build.

## Limitações

- Sem internet, o efeito não carrega (os modelos vêm do CDN). A câmera em si continua local.
- O reconhecimento funciona melhor de frente, com luz no rosto. De perfil, com o rosto tampado, muito longe ou muito escuro, a pessoa pode não ser detectada.
- A roupa usa a pose do corpo. Se os ombros não aparecerem, a roupa é estimada a partir da cabeça e pode ficar menos justa.
- As texturas são fotografias aplicadas sobre o rosto e o corpo. De perfil forte, ou com a boca muito aberta, a barba pode esticar. Não é uma simulação de tecido 3D.
- As mangas seguem os braços detectados. Se o braço sair do quadro ou duas pessoas ficarem coladas, a manga pode cruzar ou ficar curta.
- Até três pessoas. Se elas se cruzarem, o efeito pode trocar de uma para a outra por um instante.
- Em aparelhos sem GPU, o modo CPU pode ficar abaixo de 20 quadros por segundo.
- A imagem é espelhada, como um espelho.
- Navegadores sem WebAssembly não rodam o efeito.
