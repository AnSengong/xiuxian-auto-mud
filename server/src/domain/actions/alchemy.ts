import { registerAction } from '../action-kernel.ts';
import { doAlchemy } from '../alchemy.ts';
registerAction('alchemy_learn', doAlchemy);
registerAction('alchemy_craft', doAlchemy);
