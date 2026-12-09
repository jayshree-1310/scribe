#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/5a65f5a06c19d66a04c17187684257140c317fc55f69783f01d780793ee49dab/contract';
import startContract from '../../snapshots/5a65f5a06c19d66a04c17187684257140c317fc55f69783f01d780793ee49dab/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c1dca4a4e7e4150abe10f871f5dbef66dfefa837ced434271d9fcae0e39878cc/contract';
import endContract from '../../snapshots/c1dca4a4e7e4150abe10f871f5dbef66dfefa837ced434271d9fcae0e39878cc/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'auth',
        table: 'userPreference',
        column: col('birthDay', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
      this.addColumn({
        schema: 'auth',
        table: 'userPreference',
        column: col('birthMonth', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
