# Call City

Call City é uma sala de conversa pública para computadores, tablets e celulares. Cada visitante entra com um nickname, sem email ou senha, e pode trocar mensagens persistentes com outras pessoas através do backend e da base de dados do projeto.

## Desenvolvimento

```bash
pnpm dev
```

A aplicação usa React + Vite no frontend, Express + tRPC no backend e Drizzle ORM sobre MySQL. As mensagens usam atualização automática por polling para manter diferentes dispositivos sincronizados sem exigir cadastro.

## Verificações

```bash
pnpm check
pnpm build
```

## GitHub Pages

O workflow em `.github/workflows/pages.yml` publica o frontend em `https://rodriguespradodavid-cmd.github.io/callcity/`. Como o GitHub Pages é estático, as mensagens continuam a ser processadas pelo backend publicado separadamente; a variável pública `CALL_CITY_API_URL` do repositório deve apontar para esse endpoint.
