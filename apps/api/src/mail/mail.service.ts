import { Injectable, Logger } from '@nestjs/common';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Mail transport abstraction. Local development has no SMTP server, so the default transport
 * writes the message (including verification / reset links) to the application log.
 * A real transport (SMTP, SES, …) can replace `send` without touching callers.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  async send(message: MailMessage): Promise<void> {
    this.logger.log(`[mail] to=${message.to} subject="${message.subject}"\n${message.text}`);
  }
}
