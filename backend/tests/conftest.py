"""Keep tests hermetic: never talk to a real Supabase project from the suite."""

import os

os.environ["SUPABASE_URL"] = ""
os.environ["SUPABASE_SERVICE_ROLE_KEY"] = ""
os.environ["SCHEDULER_ENABLED"] = "false"
