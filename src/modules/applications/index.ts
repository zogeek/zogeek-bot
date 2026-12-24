import { logger } from '../../core/logger';
import type { BotModule } from '../../core/module';
import { APPLICATIONS_MODULE } from './application.message';
import { forgetOldApplications } from './application.service';
import { applicationPages, applications } from './commands/applications';
import { apply } from './commands/apply';
import { decisionComponents } from './decision';
import { editFormSubmits } from './edit-form';
import { applicationFormSubmit, applyButton } from './submit';

export const applicationsModule: BotModule = {
  name: APPLICATIONS_MODULE,
  label: 'Candidatures',
  emoji: '📨',
  description: "Candidate pour rejoindre l'équipe ou un projet du serveur",
  disabledNote:
    'Les boutons des candidatures déjà reçues ne marchent plus tant que le module est désactivé.',
  commands: [apply, applications],
  components: [
    applyButton,
    applicationFormSubmit,
    applicationPages,
    ...decisionComponents,
    ...editFormSubmits,
  ],
  jobs: [
    {
      name: 'anciennes candidatures',
      everyMs: 60 * 60 * 1000,
      async run() {
        const count = await forgetOldApplications();
        if (count > 0) logger.debug({ count }, 'Anciennes candidatures effacées');
      },
    },
  ],
};
