const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const functions = ['num', 'isWifeTransferType', 'monthlyExpenseRows', 'expenseBreakdown'];
const analytics = vm.createContext({});
for (const name of functions) {
  const pattern = new RegExp('^function '+name+'\\([^]*?^}', 'm');
  const source = name === 'num' ? html.match(/^function num\(.*$/m)[0] : html.match(pattern)[0];
  vm.runInContext(source, analytics);
}

const month = '2026-12';
const date = month+'-02';
const total = rows => rows.reduce((sum, row) => sum + row.cents, 0);

test('monthly spending counts booked purchases and mortgage payments, with card principal excluded', () => {
  const budget = {
    startBalances: { date, balances: { family: 500 } },
    transfers: [{ date, amount: 40, to: 'savings', purposeId: 'goal' }],
    wifeMoves: [{ date, amount: 60 }],
    wifeAdjustments: [{ date, amount: -12 }],
    creditAccounts: [{ id: 'card', kind: 'card' }, { id: 'loan', kind: 'loan' }],
    regularPayments: [{ date, target: 'credit', amount: 80 }, { date, target: 'mortgage', amount: 180 }],
    earlyRepayments: [{ date, target: 'mortgage', amount: 20 }],
    expenses: [
      { date, category: 'family', type: 'Продукты', amount: 80.01 },
      { date, category: 'family', type: 'Перевёл деньги жене', amount: 70 },
      { date, category: 'account-card', creditAccount: 'card', amount: 82, principalCents: 8000 },
      { date, category: 'account-loan', creditAccount: 'loan', amount: 30, principalCents: 2500 },
      { date: '2026-11-30', category: 'family', amount: 900 }
    ]
  };
  const rows = analytics.monthlyExpenseRows(budget, month);
  assert.equal(total(rows), 31201);
  assert.equal(rows.length, 5);
  assert.equal(rows.find(row => row.creditAccount === 'card').cents, 200);
  assert.equal(total(analytics.monthlyExpenseRows(budget, '2026-11')), 90000);
  assert.equal(analytics.monthlyExpenseRows(budget, '2026-10').length, 0);
});

test('both breakdowns reconcile to the total after deletion, including legacy envelopes', () => {
  const budget = { expenses: [
    { id: 'saved', date, category: 'old', type: 'Транспорт', amount: 12.34 },
    { id: 'deleted', date, category: 'other', type: 'Транспорт', amount: 3.21 },
    { id: 'another', date, category: 'family', type: 'Продукты', amount: 2.01 }
  ] };
  budget.expenses = budget.expenses.filter(row => row.id !== 'deleted');
  const rows = analytics.monthlyExpenseRows(budget, month);
  for (const key of ['category', 'type']) {
    const groups = analytics.expenseBreakdown(rows, row => row[key]);
    assert.equal(total(groups), 1435);
    assert.equal(groups[0].rows[0].id, 'saved');
    assert.equal(groups[0].cents / total(rows), 1234 / 1435);
  }
  assert.equal(budget.expenses[0].amount, 12.34);
});
