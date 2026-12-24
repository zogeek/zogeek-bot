import type { BotModule } from '../../core/module';
import { faq } from './commands/faq';
import { faqPages, faqs } from './commands/faqs';
import { FAQ_MODULE, faqForms } from './form';

export const faqModule: BotModule = {
  name: FAQ_MODULE,
  label: 'Réponses',
  emoji: '📌',
  description: "Affiche les réponses préparées par l'équipe aux questions fréquentes",
  commands: [faq, faqs],
  components: [...faqForms, faqPages],
};
