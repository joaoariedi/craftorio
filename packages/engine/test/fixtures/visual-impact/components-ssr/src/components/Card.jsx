import { formatMoney } from '../lib/money.js';

export function Card({ item }) {
  return (
    <div className="card">
      <span>{formatMoney(item.cents)}</span>
    </div>
  );
}
