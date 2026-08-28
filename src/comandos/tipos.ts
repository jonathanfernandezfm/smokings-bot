import type {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from 'discord.js';
import type { SlashCommandBuilder } from 'discord.js';

export interface Comando {
  data:
    | SlashCommandBuilder
    | SlashCommandOptionsOnlyBuilder
    | SlashCommandSubcommandsOnlyBuilder
    | Omit<SlashCommandBuilder, 'addSubcommand' | 'addSubcommandGroup'>;
  ejecutar(interaccion: ChatInputCommandInteraction): Promise<void>;
  autocompletar?(interaccion: AutocompleteInteraction): Promise<void>;
}
