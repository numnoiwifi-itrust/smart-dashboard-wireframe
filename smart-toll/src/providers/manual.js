// Manual Provider — user-entered data, shared by Easy Pass, M-Pass and M-Flow.
// Thin facade over the engine that always tags records with source = "manual"
// and updates LastSync (method = manual).
import { DataSource, TxType } from '../model.js';

export class ManualProvider {
  constructor(engine) {
    this.engine = engine;
  }
  /** "ยอดคงเหลือที่เห็นในแอป/ป้ายหน้าด่าน" */
  recordBalance({ cardId, amountTHB, asOf }) {
    return this.engine.recordBalance({ cardId, amountTHB, asOf, source: DataSource.MANUAL });
  }
  addToll({ cardId, accountId, plate, occurredAt, plazaName, route, amountTHB, note }) {
    return this.engine.addTransaction({ cardId, accountId, plate, occurredAt, plazaName, route, amountTHB, note, type: TxType.TOLL }, { source: DataSource.MANUAL });
  }
  addTopup({ cardId, occurredAt, amountTHB, note }) {
    return this.engine.addTransaction({ cardId, occurredAt, amountTHB, note, type: TxType.TOPUP, plazaName: null }, { source: DataSource.MANUAL });
  }
  /** M-Flow bill the user saw in the MFlowThai app / official lookup page. */
  addOutstanding({ plate, tripAt, plazaName, amountTHB, dueDate, accountId, provider }) {
    return this.engine.addOutstanding({ provider, plate, tripAt, plazaName, amountTHB, dueDate, accountId, source: DataSource.MANUAL });
  }
  /** User reports a payment they made through an official channel (Dash X does not pay). */
  recordPayment(args) {
    return this.engine.recordPayment(args);
  }
}
