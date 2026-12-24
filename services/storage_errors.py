"""Errors of Doctor's file-backed stores."""


class StateNotSavedError(RuntimeError):
    """A change was made in memory, but the store file could not be written.

    Raised where the boolean result of a change already means "found or not", so that a lost write cannot
    be answered as a success.
    """
