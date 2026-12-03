import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Média de uma grandeza numa janela de tempo. */
export interface MetricAverage {
  metric: string
  value: number
  unit: string
  sample_count: number
}

/** Linha da tabela `averages`: uma por talhão, janela e grandeza. */
export interface AverageRecord extends MetricAverage {
  id: number
  plot_address: string
  calculated_at: string
}

export class GatewayDatabase {
  private readonly db: DatabaseSync

  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS averages (
        id INTEGER PRIMARY KEY,
        plot_address TEXT NOT NULL,
        calculated_at TEXT NOT NULL,
        metric TEXT NOT NULL,
        value REAL NOT NULL,
        unit TEXT NOT NULL,
        sample_count INTEGER NOT NULL
      )
    `)
  }

  /** Grava todas as grandezas de uma janela numa única transação e devolve as linhas gravadas. */
  save(address: string, averages: MetricAverage[]): AverageRecord[] {
    const calculatedAt = new Date().toISOString()
    const insert = this.db.prepare(`
      INSERT INTO averages (plot_address, calculated_at, metric, value, unit, sample_count)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    this.db.exec('BEGIN')
    try {
      const records = averages.map((average) => {
        const { metric, value, unit, sample_count } = average
        const result = insert.run(address, calculatedAt, metric, value, unit, sample_count)
        const id = Number(result.lastInsertRowid)
        return { id, plot_address: address, calculated_at: calculatedAt, ...average }
      })
      this.db.exec('COMMIT')
      return records
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  latestId(): number {
    const row = this.db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM averages').get() as {
      id: number
    }
    return row.id
  }

  since(id: number): AverageRecord[] {
    return this.db
      .prepare('SELECT * FROM averages WHERE id > ? ORDER BY id')
      .all(id) as unknown as AverageRecord[]
  }
}
