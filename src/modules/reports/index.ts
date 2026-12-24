import { logger } from '../../core/logger';
import type { BotModule } from '../../core/module';
import { report } from './commands/report';
import { reportPages, reports } from './commands/reports';
import { decisionButtons } from './decision';
import { reportForm, reportMessageAction } from './message-action';
import { REPORTS_MODULE } from './report.message';
import { forgetReporters } from './report.service';

export const reportsModule: BotModule = {
  name: REPORTS_MODULE,
  label: 'Signalements',
  emoji: '🚩',
  description: "Préviens l'équipe d'un message ou d'un membre, en privé",
  disabledNote:
    'Les boutons des signalements déjà reçus ne marchent plus tant que le module est désactivé.',
  commands: [report, reports],
  messageActions: [reportMessageAction],
  components: [...decisionButtons, reportForm, reportPages],
  jobs: [
    {
      name: 'auteurs des anciens signalements',
      everyMs: 60 * 60 * 1000,
      async run() {
        const count = await forgetReporters();
        if (count > 0) logger.debug({ count }, 'Auteurs de signalements effacés');
      },
    },
  ],
};
