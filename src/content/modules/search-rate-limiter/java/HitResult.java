package publicapi;

record HitResult(
        long count,      // requests in the current window, including this one
        long resetMs     // time until the window resets
) {}
