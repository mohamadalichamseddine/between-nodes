package publicapi;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.core.env.Environment;
import org.springframework.web.filter.OncePerRequestFilter;

/** Asks the limiter about each request before the search sees it. */
class RateLimitFilter extends OncePerRequestFilter {
    private final Environment env;

    RateLimitFilter(Environment env) {
        this.env = env;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain next)
            throws ServletException, IOException {
        // Read the limits on every request, so they can be changed without a redeploy.
        var limiter = new RateLimiter(RateLimitConfig.load(env), env);
        if (limiter.allow(request, response)) next.doFilter(request, response);
    }
}
