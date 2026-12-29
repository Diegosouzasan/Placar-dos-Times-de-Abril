# Placar de Vendas

## Meta Recesso Ativa — contagem de INSS e CLT

**Execute [supabase-recesso-ativa-setup.sql](./supabase-recesso-ativa-setup.sql) uma vez no Supabase do placar, inclusive ao atualizar a versão anterior.** A atualização preserva a rodada atual. Em **Valor total da meta**, informe o objetivo de 100%. Em **Valor da meta conjunta**, confira quanto falta hoje e clique em **Atualizar meta** sem encerrar a rodada. Veja o [guia da Meta Recesso Ativa](./META-RECESSO-ATIVA.md).

O painel compartilhado fica em `/#/inss/admin` e `/#/clt/admin`. A demonstração em `/#/meta-recesso-ativa/demo` está disponível no servidor de desenvolvimento. O build de hospedagem exclui a simulação. Os testes da contagem rodam com `node --test server/ativa.test.ts` no Node.js 24.

## Iniciar a aplicação

Na pasta `placar-vendas`, use **Node.js 24** e execute `npm ci` na primeira instalação. `npm start` compila a aplicação e inicia o servidor local de pré-visualização com a API da Meta Recesso. Para desenvolvimento, use `npm run dev`. O terminal informa o endereço escolhido.

As telas atuais consultam o mesmo projeto Supabase. Para a hospedagem estática da nova contagem basta servir o conteúdo de `dist` após executar o SQL. Quem ainda utiliza a antiga API local `/api/recesso` deve manter o processo Node ativo e preservar a pasta privada `.recesso` ao mover a instalação. A variável `RECESSO_DB_PATH` permite configurar o arquivo SQLite dessa API.

Os testes de cálculo e persistência rodam com `node --test server/recesso-store.test.ts server/recesso-source.test.ts`. Para testar uma instância isolada, defina `RECESSO_DISABLE_SYNC=1` e informe um arquivo temporário em `RECESSO_DB_PATH`.

## Corrigir as vendas diárias da Meta Recesso

1. Acesse `/#/inss/admin/recesso` e localize o time da líder.
2. No histórico diário, clique no quadradinho com o lápis da data desejada. Dias futuros ficam desabilitados.
3. Informe o **valor completo daquele dia**, em reais (por exemplo, `1.500,00`). Zero também é permitido.
4. Confira a previsão do acumulado e clique em **Salvar valor**.

A alteração substitui o total daquele dia. Sua diferença recalcula a semana correspondente, o acumulado da equipe e da campanha, o valor restante e as metas por dia, semana e vendedor. Corrigir uma semana passada não altera as vendas da semana atual. O painel recebe os valores ao salvar; as TVs consultam as atualizações a cada três segundos. Os dias aparecem na semana real, de segunda a sexta, com lacunas para datas fora da campanha e feriados.

Um saldo anterior já cadastrado é preservado: ele não absorve mais a diferença das novas correções diárias. As bases antigas mantêm seus valores até a primeira edição; nessa edição, o saldo é preservado e passa a ser fixo. **Editar total** ajusta esse saldo em relação aos dias já preenchidos. Vendas posteriores à correção continuam sendo somadas; registros antigos recebidos com atraso do INSS não duplicam o total corrigido. O comando **Zerar Diário** continua zerando apenas o contador desde o fechamento, preservando o histórico, a semana e o acumulado.

Se outra pessoa alterar o mesmo dia, o formulário pede para reabrir com o valor atualizado. Reenviar a mesma operação não duplica o ajuste. O painel permanece compartilhado, sem login individual; cada líder utiliza a seção do próprio time.

### Supabase e armazenamento do modo antigo com SQLite

As instruções de SQLite referem-se à API local antiga. A tela atual da campanha do INSS usa as tabelas de `supabase-recesso-setup.sql`. A nova contagem conjunta usa o script próprio indicado no início deste documento.

A integração existente continua lendo `teams`, `sellers` e `sales_history` para importar a composição e as vendas do INSS.

## React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type-aware lint rules:

```js
export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...

      // Remove tseslint.configs.recommended and replace with this
      tseslint.configs.recommendedTypeChecked,
      // Alternatively, use this for stricter rules
      tseslint.configs.strictTypeChecked,
      // Optionally, add this for stylistic rules
      tseslint.configs.stylisticTypeChecked,

      // Other configs...
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```

You can also install [eslint-plugin-react-x](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-x) and [eslint-plugin-react-dom](https://github.com/Rel1cx/eslint-react/tree/main/packages/plugins/eslint-plugin-react-dom) for React-specific lint rules:

```js
// eslint.config.js
import reactX from 'eslint-plugin-react-x'
import reactDom from 'eslint-plugin-react-dom'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
