# Meta Recesso Ativa

## Atualizar a rodada que já está no ar

1. Abra o **SQL Editor** no projeto Supabase do placar. Execute o arquivo completo **supabase-recesso-ativa-setup.sql**, mesmo que já tenha executado a versão anterior. O script preserva a rodada ativa, o saldo, o histórico, a TV e a data de início. A última consulta mostra os valores em reais. Pode executá-lo novamente sem duplicar vendas.
2. Depois que o Cloudflare Pages publicar a versão da `main`, recarregue o painel e as TVs. Acesse `/#/inss/admin` ou `/#/clt/admin`. Os dois painéis controlam a mesma rodada.
3. Em **Meta Recesso Ativa**, preencha **Valor total da meta** com o objetivo completo. Confira **Valor da meta conjunta**, que já vem com o saldo que falta agora. Se o saldo na tela estiver correto, mantenha-o. Revise a porcentagem e clique em **Atualizar meta**. Mantenha a rodada aberta.
4. O saldo é recalculado a cada venda. Se uma venda entrar enquanto você digita uma correção de saldo, clique em **Usar saldo atualizado**, confira o valor e aplique a correção se ainda for necessária.

## Exemplo de preenchimento

| Campo | Valor de exemplo | O que representa |
| --- | ---: | --- |
| Valor total da meta | R$ 500.000,00 | Título da TV e base de 100% da barra |
| Valor da meta conjunta | R$ 200.000,00 | Quanto falta hoje, já considerando as vendas de todos os dias |
| Vendido até agora | R$ 300.000,00 | Calculado automaticamente, equivalente a 60% |

Com uma nova venda de R$ 10.000,00, faltam R$ 190.000,00 e o progresso chega a 62%. O sistema desconta do valor de abertura as vendas que já registrou nesta rodada, evitando somá-las duas vezes. O ajuste não cria vendas em nome de ninguém.

## Ativar uma nova rodada e escolher as TVs

- Informe os dois valores. Para iniciar em 0%, preencha os dois campos com o mesmo total. O saldo deve ser compatível com as vendas já registradas.
- Em **Exibir em**, selecione **Todas as TVs**, um nome cadastrado ou **Outra TV…**. Clique em **Ativar na TV** ou **Ativar nas TVs**. Uma única ativação vale para INSS e CLT.
- Na TV, abra `/#/inss` ou `/#/clt` e informe o nome da tela. Duas TVs com o mesmo nome recebem o mesmo placar. Para usar uma tela dedicada, identifique-a primeiro e abra `/#/meta-recesso-ativa` no mesmo navegador. Clique em **Ativar som** quando o navegador solicitar.
- **Atualizar TV** muda o destino sem alterar a contagem. **Encerrar rodada** pede confirmação e devolve as telas ao placar anterior. A próxima ativação usa o novo saldo.
- Para uma instalação manual, publique o conteúdo de `dist` após `npm run build` em `placar-vendas`. A instalação utiliza as tabelas existentes `placar_settings`, `teams`, `sellers` e `sales_history`.

## Vendas e comemorações

- A partir da ativação, as novas vendas individuais de todas as equipes INSS e CLT entram na mesma contagem. Continue lançando o **total diário do vendedor**. Ao mudar de R$ 500,00 para R$ 800,00, a venda anunciada é de R$ 300,00.
- **Zerar diário** e o fechamento semanal não apagam o acumulado. Estornos devolvem saldo até o limite registrado pelo próprio vendedor na rodada. Ajustes manuais do placar antigo e totais manuais de equipe não geram vendas individuais.
- Ao atingir 80% do alvo, a TV apresenta a reta final. Uma venda que cruza os dois limites vai direto à vitória. O saldo para em zero, a trilha toca e a TV mantém o total vendido, incluindo o excedente, até o encerramento. Reabrir a página não repete as comemorações passadas.

## Operação e acesso

O banco registra a sequência no momento da inclusão em `sales_history`. Cada TV recebe avisos do Supabase Realtime e também confere o estado a cada cinco segundos. Quando há várias vendas juntas, os anúncios aparecem em ordem. O painel mostra o acumulado mais recente mesmo enquanto as TVs concluem a fila.

A tabela `recesso_ativa` guarda a rodada e a TV escolhida. `goal_cents` é o objetivo total em centavos. `opening_sold_cents` representa as vendas anteriores à ativação. `sold_cents` inclui essa abertura e as novas vendas líquidas. A tabela `recesso_ativa_vendas` guarda os eventos. A função `registrar_venda_placar` grava os totais e o histórico juntos.

**Acesso compartilhado.** A meta usa as permissões de edição das configurações de INSS ou CLT. O código adicional foi retirado. Se o projeto permite edição anônima de `placar_settings`, quem tem esse acesso também pode ativar, alterar ou encerrar a meta, inclusive pela API. A seleção da TV controla a exibição. Ela não restringe a leitura dos nomes e valores da rodada por quem tem acesso de leitura ao placar. Mantenha qualquer chave de serviço fora do site.

## Testar sem lançar vendas

No servidor de desenvolvimento, abra `/#/meta-recesso-ativa/demo` ou clique em **Testar animações** no painel. Para testar sem internet, abra o arquivo avulso **Demonstracao.html** e clique em **Iniciar teste**. A simulação usa dados fictícios e fica fora do pacote de hospedagem.
