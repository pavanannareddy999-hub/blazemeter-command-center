import os
import ssl


def make_ssl_context(ca_bundle: str | None = None, strict: bool = False) -> ssl.SSLContext:
    """Certificate verification stays ON. Designed for corporate TLS-inspection proxies:

    * BM_CA_BUNDLE -> PEM file with your company root CA
    * truststore (installed by default) -> uses the OS certificate store, where IT installs the company CA
    * Python 3.13 enables VERIFY_X509_STRICT, which rejects many company CAs ("Basic Constraints of CA
      cert not marked critical"). Only that flag is relaxed; BM_STRICT_TLS=true keeps it.
    """
    ca = ca_bundle or os.environ.get("SSL_CERT_FILE") or os.environ.get("REQUESTS_CA_BUNDLE")
    if ca:
        ctx = ssl.create_default_context(cafile=ca)
    else:
        try:
            import truststore

            ctx = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        except Exception:
            ctx = ssl.create_default_context()
    if not strict and hasattr(ssl, "VERIFY_X509_STRICT"):
        ctx.verify_flags &= ~ssl.VERIFY_X509_STRICT
    return ctx


TLS_HINT = (
    "TLS certificate problem - usually a company proxy re-signing HTTPS. Export your company root CA as a .pem "
    "file and set BM_CA_BUNDLE=/path/to/company-ca.pem (truststore is already used when available)."
)
