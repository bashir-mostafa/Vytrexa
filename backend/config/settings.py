from pathlib import Path
import environ
from dotenv import load_dotenv

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent.parent  # Points to project root where .env is located

# Load .env file
load_dotenv(BASE_DIR / '.env')

# Quick-start development settings - unsuitable for production
SECRET_KEY = environ.Env().str('SECRET_KEY', default='django-insecure-ylk_gdur0&7)dhp&6lb)h^3bvjt5$!ry)#jprr=m(5a*ho7fec')

DEBUG = environ.Env().bool('DEBUG', default=True)
IS_PRODUCTION = environ.Env().str('DJANGO_ENV', default='development') == 'production'
if IS_PRODUCTION:
    SECRET_KEY = environ.Env().str('SECRET_KEY')
    if len(SECRET_KEY) < 50 or SECRET_KEY.startswith('django-insecure-'):
        raise ValueError('Production SECRET_KEY must be a strong, unique secret.')
    DEBUG = False

ALLOWED_HOSTS = environ.Env().list('ALLOWED_HOSTS') if IS_PRODUCTION else ['*']
if IS_PRODUCTION and (not ALLOWED_HOSTS or '*' in ALLOWED_HOSTS):
    raise ValueError('Set explicit ALLOWED_HOSTS for production.')

OLLAMA_URL = environ.Env().str(
    'OLLAMA_URL',
    default='http://localhost:11434/api/generate',
)
OLLAMA_MODEL = environ.Env().str('OLLAMA_MODEL', default='llama3.2')
OLLAMA_TIMEOUT_SECONDS = environ.Env().int('OLLAMA_TIMEOUT_SECONDS', default=180)


# Application definition

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'rest_framework',
    'corsheaders',
    'core',
    'accounts',
    'patients',
    'clinical',
    'diagnostics',
    'pharmacy',
    'operations',
    'ministry',
    'ai_assistant',
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
    'core.middleware.TenantContextMiddleware',
]

ROOT_URLCONF = 'config.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'


# Database
# Configure PostgreSQL 'vytrexa' using non-superuser role 'vytrexa_app'
# Tests use a separate database because fixtures can delete records.
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': environ.Env().str('DB_NAME', default='vytrexa'),
        'TEST': {
            'NAME': 'test_vytrexa',
        },
        'USER': environ.Env().str('DB_USER', default='vytrexa_app'),
        'PASSWORD': environ.Env().str('DB_PASSWORD') if IS_PRODUCTION else environ.Env().str('DB_PASSWORD', default='vytrexa_app_password'),
        'HOST': environ.Env().str('DB_HOST', default='localhost'),
        'PORT': environ.Env().str('DB_PORT', default='5432'),
    }
}


# Password validation
AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator',
    },
]


# Internationalization
LANGUAGE_CODE = 'en-us'

TIME_ZONE = environ.Env().str('TIME_ZONE', default='UTC')

USE_I18N = True

USE_TZ = True


# Static files (CSS, JavaScript, Images)
STATIC_URL = 'static/'

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# Custom User Model
AUTH_USER_MODEL = 'accounts.User'

# Django REST Framework & SimpleJWT Configuration
REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': (
        'rest_framework_simplejwt.authentication.JWTAuthentication',
    ),
    'DEFAULT_PERMISSION_CLASSES': (
        'rest_framework.permissions.IsAuthenticated',
    ),
}

from datetime import timedelta

SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME': timedelta(minutes=60),
    'REFRESH_TOKEN_LIFETIME': timedelta(days=1),
    'ROTATE_REFRESH_TOKENS': True,
    'BLACKLIST_AFTER_ROTATION': False,
    'ALGORITHM': 'HS256',
    'SIGNING_KEY': SECRET_KEY,
    'AUTH_HEADER_TYPES': ('Bearer',),
    'USER_ID_FIELD': 'id',
    'USER_ID_CLAIM': 'user_id',
    'TOKEN_TYPE_CLAIM': 'token_type',
}

CORS_ALLOWED_ORIGINS = [
    origin.strip() for origin in environ.Env().str('CORS_ALLOWED_ORIGINS', default='http://localhost:3000,http://localhost:5173').split(',') if origin.strip()
]
if IS_PRODUCTION:
    CORS_ALLOWED_ORIGINS = environ.Env().list('CORS_ALLOWED_ORIGINS')
    CSRF_TRUSTED_ORIGINS = environ.Env().list('CSRF_TRUSTED_ORIGINS')
    SECURE_SSL_REDIRECT = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    SECURE_HSTS_SECONDS = 31536000
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    X_FRAME_OPTIONS = 'DENY'
