/** Original inventory abilities use item:<display name>; syntax never grants ownership. */
export function consumableAbilityId(value:unknown):value is string{return typeof value==='string'&&/^item:[^\u0000-\u001f\u007f]{1,100}$/.test(value);}
