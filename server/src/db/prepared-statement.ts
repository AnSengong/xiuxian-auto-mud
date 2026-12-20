import type {DatabaseSync} from 'node:sqlite';

// Cache query plans only. Each execution still reads current rows and binds all
// parameters; connections, transactions and SQLite schema invalidation stay native.
const connections=new WeakMap<DatabaseSync,Map<string,ReturnType<DatabaseSync['prepare']>>>();
export function preparedStatement(db:DatabaseSync,sql:string):ReturnType<DatabaseSync['prepare']> {
 let statements=connections.get(db);if(!statements){statements=new Map();connections.set(db,statements);}
 const previous=statements.get(sql);if(previous)return previous;
 const statement=db.prepare(sql);
 if(statements.size>=128)statements.delete(statements.keys().next().value!);
 statements.set(sql,statement);return statement;
}
