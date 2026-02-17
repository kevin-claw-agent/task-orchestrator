from setuptools import setup, find_packages

setup(
    name="task-orchestrator",
    version="1.0.0",
    description="Python worker runtime for distributed task orchestrator",
    packages=find_packages(where="src"),
    package_dir={"": "src"},
    install_requires=[
        "redis>=5.0.0",
        "aiohttp>=3.9.0",
        "python-dotenv>=1.0.0",
        "pydantic>=2.5.0",
    ],
    python_requires=">=3.9",
    entry_points={
        "console_scripts": [
            "task-worker=task_orchestrator.worker:main",
        ],
    },
)
