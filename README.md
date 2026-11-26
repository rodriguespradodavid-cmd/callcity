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
