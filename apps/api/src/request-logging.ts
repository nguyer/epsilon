import { LogController, type FastifyRequest, type FastifyReply } from "fastify";
/** Silence successful probe traffic without silencing errors or ordinary requests. */
export class RequestLogging extends LogController {
  constructor(
    private logHealthChecks = process.env.LOG_HEALTH_CHECKS === "true",
  ) {
    super();
  }
  private quietProbe(request: FastifyRequest) {
    return (
      !this.logHealthChecks &&
      (request.method === "GET" || request.method === "HEAD") &&
      request.url.split("?", 1)[0] === "/api/health"
    );
  }
  override incomingRequest(request: FastifyRequest, reply: FastifyReply) {
    if (!this.quietProbe(request)) super.incomingRequest(request, reply);
  }
  override requestCompleted(
    error: Error | null | undefined,
    request: FastifyRequest,
    reply: FastifyReply,
  ) {
    if (!this.quietProbe(request)) {
      super.requestCompleted(error, request, reply);
    } else if (error || reply.statusCode < 200 || reply.statusCode >= 300) {
      request.log.warn(
        {
          req: request,
          res: reply,
          err: error,
          responseTime: reply.elapsedTime,
        },
        "health check failed",
      );
    }
  }
}
