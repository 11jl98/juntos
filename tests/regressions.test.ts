import test from "node:test";
import assert from "node:assert/strict";
import { applyCommand, emptyState } from "../src/domain/commands";
import {
  invoice,
  settlement,
  summarize,
  goalPlans,
  accountBalance,
} from "../src/domain/finance";
import { firstInvoice } from "../src/domain/money";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { Forms } from "../src/components/forms";
import { Auth } from "../src/components/auth";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { registerInvitedUser } from "../src/lib/invited-registration";
import { Cards } from "../src/components/cards";
import { Entries } from "../src/components/entries";
import { Overview } from "../src/components/overview";
import { Planning } from "../src/components/planning";
import { Settings } from "../src/components/settings";
import { brl } from "../src/domain/money";
import { assertRevision } from "../src/domain/revision";
import { DEFAULT_BUDGET } from "../src/domain/types";
function fixture() {
  const s = emptyState();
  s.accounts = [
    {
      id: "a",
      name: "Ana",
      owner: "a",
      opening: 0,
      openingDate: "2026-01-01",
      primary: true,
    },
    {
      id: "b",
      name: "Beto",
      owner: "b",
      opening: 0,
      openingDate: "2026-01-01",
      primary: true,
    },
  ];
  s.cards = [
    {
      id: "c",
      name: "C",
      owner: "a",
      limit: 100000,
      closing: 5,
      due: 12,
      color: "purple",
    },
  ];
  return s;
}
const run = (
  s: ReturnType<typeof fixture>,
  c: Parameters<typeof applyCommand>[1],
) => applyCommand(s, c, "test", "2026-11-10");
function charge(
  s: ReturnType<typeof fixture>,
  id: string,
  month: string,
  amount = 10000,
  splitA = 50,
) {
  return run(s, {
    type: "purchase",
    id,
    description: id,
    amount,
    date: month + "-01",
    firstDue: month + "-12",
    count: 1,
    cardId: "c",
    categoryId: "housing",
    person: "a",
    splitA,
  });
}
function pay(
  s: ReturnType<typeof fixture>,
  id: string,
  month: string,
  amount = 10000,
) {
  return run(s, {
    type: "payInvoice",
    id,
    cardId: "c",
    month,
    amount,
    accountId: "a",
    person: "a",
    date: month + "-12",
  });
}
test("first invoice always follows actual clamped closing date", () =>
  assert.equal(firstInvoice("2027-02-01", 30, 31), "2027-03-31"));
test("account owner cannot change after settlement transfer", () => {
  let s = fixture();
  s = run(s, {
    type: "transfer",
    id: "t",
    from: "a",
    to: "b",
    amount: 10000,
    date: "2026-11-01",
    settle: true,
  });
  assert.throws(() =>
    run(s, { type: "account", value: { ...s.accounts[0], owner: "b" } }),
  );
  assert.throws(() =>
    run(s, {
      type: "account",
      value: { ...s.accounts[0], openingDate: "2026-12-01" },
    }),
  );
});
test("opening an expense editor preserves its custom split", () => {
  const s = fixture();
  s.entries.push({
    id: "e",
    kind: "expense",
    description: "Rent",
    amount: 10000,
    date: "2026-11-10",
    categoryId: "housing",
    accountId: "a",
    person: "a",
    splitA: 70,
    paidDate: null,
  });
  const html = renderToStaticMarkup(
    createElement(Forms, {
      state: s,
      month: "2026-11",
      dialog: { kind: "entry", id: "e" },
      onClose: () => {},
      open: () => {},
      dispatch: async () => true,
    }),
  );
  assert.match(html, /<option value="custom" selected="">/);
  assert.match(html, /name="splitA"[^>]*value="70"/);
});
test("new expenses inherit the configured planning split", () => {
  const s = fixture();
  s.budgets["2026-11"] = {
    ...DEFAULT_BUDGET,
    splitMode: "fixed",
    splitA: 70,
  };
  const html = renderToStaticMarkup(
    createElement(Forms, {
      state: s,
      month: "2026-11",
      dialog: { kind: "entry" },
      onClose: () => {},
      open: () => {},
      dispatch: async () => true,
    }),
  );
  assert.match(html, /<option value="configured" selected="">/);
});
test("expense form explains automatic debits from primary accounts", () => {
  const html = renderToStaticMarkup(
    createElement(Forms, {
      state: fixture(),
      month: "2026-11",
      dialog: { kind: "entry" },
      onClose: () => {},
      open: () => {},
      dispatch: async () => true,
    }),
  );
  assert.match(html, /cotas serão debitadas automaticamente/);
  assert.match(html, /conta não precisa ser selecionada/);
  assert.doesNotMatch(html, /Quem paga/);
});
test("individual expense editor offers the responsible person's benefit account", () => {
  const s = fixture();
  s.accounts.push({
    id: "va",
    name: "VA Mercado",
    owner: "a",
    opening: 0,
    openingDate: "2026-01-01",
    primary: false,
    kind: "benefit",
  });
  s.entries.push({
    id: "market-va",
    kind: "expense",
    description: "Mercado",
    amount: 81400,
    date: "2026-11-10",
    categoryId: "market",
    accountId: "va",
    paymentAccountId: "va",
    person: "a",
    splitA: 100,
    paidDate: null,
  });
  const html = renderToStaticMarkup(
    createElement(Forms, {
      state: s,
      month: "2026-11",
      dialog: { kind: "entry", id: "market-va" },
      onClose: () => {},
      open: () => {},
      dispatch: async () => true,
    }),
  );
  assert.match(html, /Conta usada para pagar/);
  assert.match(html, /value="va" selected=""/);
  assert.match(html, /VA Mercado · Vale-alimentação/);
  assert.doesNotMatch(html, /value="b">Beto/);
  const accountHtml = renderToStaticMarkup(
    createElement(Forms, {
      state: s,
      month: "2026-11",
      dialog: { kind: "account", id: "va" },
      onClose: () => {},
      open: () => {},
      dispatch: async () => true,
    }),
  );
  assert.match(accountHtml, /value="benefit" selected=""/);
});
test("income form identifies the owner of each optional account", () => {
  const s = fixture();
  s.entries.push({
    id: "salary",
    kind: "income",
    description: "Salário",
    amount: 100000,
    date: "2026-11-05",
    categoryId: "salary",
    accountId: "a",
    person: "a",
    splitA: 50,
    paidDate: null,
  });
  const html = renderToStaticMarkup(
    createElement(Forms, {
      state: s,
      month: "2026-11",
      dialog: { kind: "entry", id: "salary" },
      onClose: () => {},
      open: () => {},
      dispatch: async () => true,
    }),
  );
  assert.match(html, /Ana · Você/);
  assert.match(html, /Beto · Seu amor/);
});
test("planning shows discretionary card and non-card spending with safeguards", () => {
  const s = fixture();
  s.entries.push(
    {
      id: "fun-cash",
      kind: "expense",
      description: "Cinema",
      amount: 10000,
      date: "2026-11-05",
      categoryId: "leisure",
      accountId: "a",
      person: "a",
      splitA: 100,
      paidDate: null,
    },
    {
      id: "fun-card",
      kind: "expense",
      description: "Show",
      amount: 20000,
      date: "2026-11-06",
      categoryId: "leisure",
      accountId: "a",
      person: "a",
      splitA: 100,
      paidDate: null,
      cardId: "c",
    },
  );
  const html = renderToStaticMarkup(
    createElement(Planning, {
      state: s,
      month: "2026-11",
      open: () => {},
      dispatch: async () => true,
    }),
  );
  assert.match(html, /Gastos que podem abrir espaço para metas/);
  assert.match(html, /Cartão:.*200,00.*À vista \/ outros:.*100,00/);
  assert.match(html, /nem cria aportes/);
});
test("new card purchases default to the cardholder as an individual expense", () => {
  const s = fixture();
  const html = renderToStaticMarkup(
    createElement(Forms, {
      state: s,
      month: "2026-11",
      dialog: { kind: "purchase" },
      onClose: () => {},
      open: () => {},
      dispatch: async () => true,
    }),
  );
  assert.match(html, /<option value="individual" selected="">/);
  assert.match(html, /C · Você/);
  assert.match(html, /titular deste cartão/);
});
test("subscription is created from the card purchase dialog", () => {
  const s = fixture();
  const html = renderToStaticMarkup(
    createElement(Forms, {
      state: s,
      month: "2026-11",
      dialog: { kind: "purchase", id: "c", mode: "subscription" },
      onClose: () => {},
      open: () => {},
      dispatch: async () => true,
    }),
  );
  assert.match(html, /Nova assinatura no cartão/);
  assert.match(html, /value="subscription" selected=""/);
  assert.match(html, /Cartão/);
  assert.match(html, /Data da primeira cobrança na fatura/);
  assert.match(html, /Não é um parcelamento/);
  assert.doesNotMatch(html, /Número de parcelas/);
});
test("card subscriptions are managed in Cards, not listed in Entries", () => {
  const s = fixture();
  s.rules.push({
    id: "netflix",
    kind: "expense",
    description: "Netflix",
    amount: 5590,
    categoryId: "leisure",
    cardId: "c",
    person: "a",
    splitA: 100,
    start: "2026-11-12",
    end: null,
  });
  const props = {
    state: s,
    month: "2026-11",
    open: () => {},
    dispatch: async () => true,
  };
  const cardsHtml = renderToStaticMarkup(createElement(Cards, props));
  const entriesHtml = renderToStaticMarkup(createElement(Entries, props));
  assert.match(cardsHtml, /Assinaturas mensais/);
  assert.match(cardsHtml, /Netflix/);
  assert.match(cardsHtml, /Editar futuras/);
  assert.doesNotMatch(entriesHtml, /Netflix/);
});
test("settings replaces activity with account outflows without deleting audit data", () => {
  const s = fixture();
  s.audit.push({
    actor: "ana",
    action: "entry:private-audit",
    at: "2026-11-10T12:00:00Z",
  });
  s.entries.push({
    id: "shared-history",
    kind: "expense",
    description: "Mercado compartilhado",
    amount: 10001,
    date: "2026-10-25",
    paidDate: "2026-11-10",
    categoryId: "food",
    accountId: "a",
    person: "a",
    splitA: 70,
    accountDebits: [
      { accountId: "a", amount: 7001 },
      { accountId: "b", amount: 3000 },
    ],
  });
  const audit = structuredClone(s.audit);
  const html = renderToStaticMarkup(
    createElement(Settings, {
      state: s,
      month: "2026-11",
      open: () => {},
      dispatch: async () => true,
      invite: async () => "",
      mode: "demo",
    }),
  );
  assert.match(html, /Histórico de saídas de Ana/);
  assert.match(html, /Mercado compartilhado/);
  assert.match(html, /10\/11\/2026/);
  assert.ok(html.includes(brl(7001)));
  assert.ok(html.includes(brl(3000)));
  assert.doesNotMatch(html, /Atividade do espaço|private-audit/);
  assert.deepEqual(s.audit, audit);
  const empty = renderToStaticMarkup(
    createElement(Settings, {
      state: s,
      month: "2026-12",
      open: () => {},
      dispatch: async () => true,
      invite: async () => "",
      mode: "demo",
    }),
  );
  assert.match(empty, /Nenhuma saída nesta conta/);
  assert.doesNotMatch(empty, /Mercado compartilhado/);
});
test("entries show exact personal amounts for shared and individual splits", () => {
  const s = fixture();
  s.names = ["Ana", "Beto"];
  const base = {
    kind: "expense" as const,
    amount: 10001,
    date: "2026-11-10",
    paidDate: null,
    categoryId: "food",
    accountId: "a",
    person: "a" as const,
  };
  s.entries = [
    { ...base, id: "shared", description: "Compartilhada", splitA: 70 },
    { ...base, id: "individual-a", description: "Individual Ana", splitA: 100 },
    { ...base, id: "individual-b", description: "Individual Beto", splitA: 0 },
    {
      ...base,
      id: "income",
      description: "Salário",
      kind: "income",
      splitA: 50,
    },
  ];
  const html = renderToStaticMarkup(
    createElement(Entries, {
      state: s,
      month: "2026-11",
      open: () => {},
      dispatch: async () => true,
    }),
  );
  const rows = html.split("<tbody>")[1].split("</tbody>")[0].split("</tr>");
  assert.ok(rows[0].includes(`Ana: ${brl(7001)}`));
  assert.ok(rows[0].includes(`Beto: ${brl(3000)}`));
  assert.ok(rows[1].includes(`Ana: ${brl(10001)}`));
  assert.ok(!rows[1].includes("Beto:"));
  assert.ok(rows[2].includes(`Beto: ${brl(10001)}`));
  assert.ok(!rows[2].includes("Ana:"));
  assert.ok(!rows[3].includes('class="entry-split"'));
});
test("financial tables expose mobile labels and retain their actions", () => {
  const s = charge(fixture(), "purchase-mobile", "2026-11");
  const props = {
    state: s,
    month: "2026-11",
    open: () => {},
    dispatch: async () => true,
    onPersonChange: () => {},
  };
  const entries = renderToStaticMarkup(createElement(Entries, props));
  const overview = renderToStaticMarkup(createElement(Overview, props));
  const cards = renderToStaticMarkup(createElement(Cards, props));
  assert.match(entries, /aria-label="Filtrar pessoa"/);
  assert.match(entries, /data-label="Divisão"/);
  assert.match(entries, /data-label="Ações"/);
  assert.match(entries, /Estornar/);
  assert.match(overview, /data-label="Categoria"/);
  assert.match(overview, /data-label="Valor"/);
  assert.match(cards, /data-label="Vencimento"/);
  assert.match(cards, /data-label="Ajuste"/);
  assert.match(cards, /Estornar/);
});
test("account creation is hidden unless the visitor has a household invitation", () => {
  const login = renderToStaticMarkup(
    createElement(Auth, { onDemo: () => {}, allowSignup: false }),
  );
  const invited = renderToStaticMarkup(
    createElement(Auth, { onDemo: () => {}, allowSignup: true }),
  );
  assert.doesNotMatch(login, /Criar uma conta pelo convite/);
  assert.match(invited, /Criar minha conta/);
  assert.match(invited, /Já tenho uma conta/);
  assert.doesNotMatch(login, /Esqueci minha senha/);
});
test("registration checks the invitation and capacity before creating a user", async () => {
  const token = "x".repeat(72);
  const registration = { token, email: "b@test.com", password: "password123" };
  let validInvite = false;
  let members = 1;
  let created = 0;
  const db = createClient("http://localhost:9999", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname === "/rest/v1/invitations") {
          assert.equal(url.searchParams.get("token_hash"), `eq.${createHash("sha256").update(token).digest("hex")}`);
          assert.equal(url.searchParams.get("email"), "eq.b@test.com");
          assert.equal(url.searchParams.get("used_at"), "is.null");
          assert.match(url.searchParams.get("expires_at") ?? "", /^gt\./);
          return new Response(JSON.stringify(validInvite ? [{ household_id: "household" }] : []), { status: 200 });
        }
        if (url.pathname === "/rest/v1/household_members") {
          assert.equal(url.searchParams.get("household_id"), "eq.household");
          return new Response(null, { status: 200, headers: { "content-range": `0-0/${members}` } });
        }
        if (url.pathname === "/auth/v1/admin/users") {
          created++;
          assert.deepEqual(JSON.parse(String(init?.body)), {
            email: registration.email,
            password: registration.password,
            email_confirm: true,
          });
          return new Response(JSON.stringify({ id: "user" }), { status: 200 });
        }
        throw new Error(`Unexpected request: ${url.pathname}`);
      },
    },
  });
  assert.equal((await registerInvitedUser(db, registration)).status, 403);
  assert.equal(created, 0);
  validInvite = true;
  members = 2;
  assert.equal((await registerInvitedUser(db, registration)).status, 403);
  assert.equal(created, 0);
  members = 1;
  assert.equal((await registerInvitedUser(db, registration)).status, 200);
  assert.equal(created, 1);
});
test("opened form revision rejects stale edit even after a background refresh", () => {
  assert.throws(() => assertRevision(3, 4), /atualiz/i);
  assert.doesNotThrow(() => assertRevision(4, 4));
});
test("materializing March generates skipped January and February recurring obligations", () => {
  let s = fixture();
  s = run(s, {
    type: "recurring",
    value: {
      id: "r",
      description: "Rent",
      kind: "expense",
      amount: 10000,
      categoryId: "housing",
      accountId: "a",
      person: "a",
      splitA: 50,
      start: "2026-01-31",
      end: null,
    },
  });
  s = run(s, { type: "materialize", month: "2026-03" });
  assert.deepEqual(
    s.entries.map((e) => e.date),
    ["2026-01-31", "2026-02-28", "2026-03-31"],
  );
  assert.equal(summarize(s, "2026-03").pending, 30000);
});
test("deleting a recurrence occurrence does not resurrect it on materialize", () => {
  let s = fixture();
  s = run(s, {
    type: "recurring",
    value: {
      id: "r",
      description: "Rent",
      kind: "expense",
      amount: 10000,
      categoryId: "housing",
      accountId: "a",
      person: "a",
      splitA: 50,
      start: "2026-11-01",
      end: null,
    },
  });
  s = run(s, { type: "materialize", month: "2026-11" });
  s = run(s, { type: "delete", entity: "entry", id: "r:2026-11" });
  s = run(s, { type: "materialize", month: "2026-11" });
  assert.equal(s.entries.length, 0);
});
test("future receipt remains pending in past monthly projection", () => {
  const s = fixture();
  s.entries.push({
    id: "income",
    kind: "income",
    description: "Salary",
    amount: 10000,
    date: "2026-11-10",
    categoryId: "salary",
    accountId: "a",
    person: "a",
    splitA: 100,
    paidDate: "2026-12-01",
  });
  assert.equal(summarize(s, "2026-11").received, 0);
  assert.equal(summarize(s, "2026-11").projected, 10000);
});
test("planned withdrawals cannot reserve the same savings twice", () => {
  let s = fixture();
  s.goals.push({
    id: "g",
    name: "Goal",
    initial: 10000,
    target: 20000,
    deadline: "2027-01-01",
    priority: 1,
    group: "reserve",
  });
  s = run(s, {
    type: "movement",
    value: {
      id: "w1",
      goalId: "g",
      amount: -7000,
      accountId: "a",
      date: "2026-11-10",
      planned: true,
    },
  });
  assert.throws(() =>
    run(s, {
      type: "movement",
      value: {
        id: "w2",
        goalId: "g",
        amount: -7000,
        accountId: "a",
        date: "2026-11-11",
        planned: true,
      },
    }),
  );
});
test("future goal contribution does not rewrite historical goal balance", () => {
  const s = fixture();
  s.goals.push({
    id: "g",
    name: "Goal",
    initial: 0,
    target: 30000,
    deadline: "2027-01-01",
    priority: 1,
    group: "reserve",
  });
  s.movements.push({
    id: "x",
    goalId: "g",
    amount: 10000,
    date: "2026-12-05",
    accountId: "a",
    planned: false,
  });
  assert.equal(goalPlans(s, "2026-11")[0].saved, 0);
});
test("already saved money does not affect account or monthly contributions", () => {
  let s = fixture();
  s.accounts[0].opening = 50000;
  s.goals.push({
    id: "g", name: "Goal", initial: 0, target: 30000,
    deadline: "2027-01-01", priority: 1, group: "reserve",
  });
  s = run(s, {
    type: "movement",
    value: { id: "x", goalId: "g", amount: 10000, date: "2026-11-10", accountId: "a", planned: false },
  });
  assert.equal(accountBalance(s, "a"), 40000);
  const history = () => renderToStaticMarkup(createElement(Planning, {
    state: s, month: "2026-11", open: () => {}, dispatch: async () => true,
  }));
  assert.match(history(), /Aporte · Ana/);
  assert.match(history(), /Corrigir para já guardado/);
  s = run(s, { type: "markMovementSaved", id: "x" });
  assert.match(history(), /Já guardado fora das contas/);
  assert.doesNotMatch(history(), /Corrigir para já guardado/);
  assert.equal(accountBalance(s, "a"), 50000);
  assert.equal(goalPlans(s, "2026-11")[0].saved, 10000);
  assert.equal(summarize(s, "2026-11").contributed, 0);
  assert.equal(summarize(s, "2026-11").used[2], 0);
  s = run(s, { type: "movement", value: { id: "y", goalId: "g", amount: 5000, date: "2026-11-11", planned: false } });
  assert.equal(goalPlans(s, "2026-11")[0].saved, 15000);
  assert.equal(accountBalance(s, "a"), 50000);
  assert.throws(() => run(s, { type: "movement", value: { id: "z", goalId: "g", amount: -100, date: "2026-11-11", planned: false } }));
  assert.throws(() => run(s, { type: "movement", value: { id: "z", goalId: "g", amount: 100, date: "2026-11-11", planned: true } }));
  assert.throws(() => run(s, { type: "markMovementSaved", id: "x" }));
});
test("cross invoice refund cannot silently cancel an earlier unpaid invoice", () => {
  let s = charge(fixture(), "jan", "2026-01");
  s = run(s, {
    type: "refund",
    id: "refund",
    entryId: "jan-1",
    amount: 10000,
    date: "2026-02-12",
  });
  assert.equal(invoice(s, "c", "2026-01").open, 10000);
  assert.equal(summarize(s, "2026-02").pending, 10000);
});
test("paying refunded old invoice still allocates cash and funds a later credited purchase", () => {
  let s = charge(fixture(), "jan", "2026-01");
  s = charge(s, "feb", "2026-02", 10000, 0);
  s = run(s, {
    type: "refund",
    id: "refund",
    entryId: "jan-1",
    amount: 10000,
    date: "2026-02-12",
  });
  s = pay(s, "payment", "2026-01");
  assert.equal(
    s.payments[0].allocations.reduce((n, a) => n + a.amount, 0),
    10000,
  );
  assert.equal(invoice(s, "c", "2026-02").open, 0);
  assert.equal(settlement(s), 10000);
});
test("credit carries once through multiple invoices without an unrelated overdue invoice consuming it", () => {
  let s = charge(fixture(), "old", "2026-01", 10000);
  s = charge(s, "feb", "2026-02", 10000);
  s = pay(s, "paid-feb", "2026-02");
  s = run(s, {
    type: "refund",
    id: "r",
    entryId: "feb-1",
    amount: 10000,
    date: "2026-02-12",
  });
  s = charge(s, "mar", "2026-03", 4000);
  s = charge(s, "apr", "2026-04", 7000);
  assert.equal(invoice(s, "c", "2026-03").open, 0);
  assert.equal(invoice(s, "c", "2026-03").credit, 6000);
  assert.equal(invoice(s, "c", "2026-04").open, 1000);
  assert.equal(summarize(s, "2026-04").pending, 11000);
});
test("import rollback rejects a reconciled batch and leaves unrelated entries intact", () => {
  let s = fixture();
  const e = {
    id: "imported",
    kind: "expense" as const,
    description: "Test",
    amount: 1000,
    date: "2026-11-10",
    categoryId: "housing",
    accountId: "a",
    person: "a" as const,
    splitA: 50,
    paidDate: null,
  };
  s = run(s, {
    type: "import",
    id: "batch",
    hash: "hash",
    description: "file.csv",
    entries: [e],
  });
  s = run(s, { type: "payEntry", id: e.id, date: "2026-11-10" });
  assert.throws(() => run(s, { type: "undoImport", id: "batch" }));
});

test("editing future recurrence preserves unvisited previous months", () => {
  let s = fixture();
  s = run(s, {
    type: "recurring",
    value: {
      id: "r",
      description: "Rent",
      kind: "expense",
      amount: 10000,
      categoryId: "housing",
      accountId: "a",
      person: "a",
      splitA: 50,
      start: "2026-01-10",
      end: null,
    },
  });
  s = run(s, {
    type: "recurring",
    value: { ...s.rules[0], amount: 20000, start: "2026-03-10" },
  });
  s = run(s, { type: "materialize", month: "2026-03" });
  assert.deepEqual(
    s.entries.map((e) => [e.date, e.amount]),
    [
      ["2026-01-10", 10000],
      ["2026-02-10", 10000],
      ["2026-03-10", 20000],
    ],
  );
});

test("partially paid same invoice refund releases only already funded excess", () => {
  let s = charge(fixture(), "one", "2026-01", 10000);
  s = pay(s, "first", "2026-01", 6000);
  s = run(s, {
    type: "refund",
    id: "r",
    entryId: "one-1",
    amount: 8000,
    date: "2026-01-12",
  });
  assert.equal(invoice(s, "c", "2026-01").credit, 4000);
  assert.equal(settlement(s), 1000);
  s = charge(s, "two", "2026-02", 6000, 0);
  assert.equal(invoice(s, "c", "2026-02").open, 2000);
  assert.equal(settlement(s), 5000);
  s = pay(s, "second", "2026-02", 2000);
  assert.equal(settlement(s), 7000);
});
